import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = path.resolve(process.cwd());
const UPDATE_CONFIG_PATH = path.join(PROJECT_ROOT, '.update-config.json');
const DEPS_HASH_PATH = path.join(PROJECT_ROOT, '.deps-hash');

export const UPDATE_RESTART_EXIT_CODE = 75;

export interface UpdatePreferences {
  autoCheckOnLaunch: boolean;
  autoApplyOnLaunch: boolean;
}

export interface UpdateStatus {
  isGitRepo: boolean;
  remoteUrl: string | null;
  branch: string | null;
  currentCommit: string | null;
  currentMessage: string | null;
  currentDate: string | null;
  remoteCommit: string | null;
  commitsBehind: number;
  pendingChanges: Array<{ hash: string; message: string; date: string }>;
  depsWillChange: boolean;
  dirtyTrackedFiles: number;
  updateAvailable: boolean;
  checkedAt: string;
  preferences: UpdatePreferences;
  error?: string;
}

export function validateGitRemoteUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('GitHub depo adresi boş bırakılamaz (ör. https://github.com/kullanici/tunga-ai.git).');
  }
  if (trimmed.startsWith('-')) {
    throw new Error('Geçersiz depo adresi.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Geçersiz URL formatı. Örnek: https://github.com/kullanici/tunga-ai.git');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Güvenlik nedeniyle yalnızca https:// Git depo adresleri desteklenir.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL içinde kullanıcı adı veya token bulundurmayın.');
  }
  if (!parsed.pathname || parsed.pathname === '/') {
    throw new Error('Depo yolu eksik (ör. https://github.com/kullanici/tunga-ai.git).');
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function didDependenciesChange(changedFiles: string[]): boolean {
  return changedFiles.some((f) => {
    const base = f.trim().replace(/^\/+/, '');
    return base === 'package.json' || base === 'package-lock.json';
  });
}

export function computePackageJsonHash(): string {
  const pkgPath = path.join(PROJECT_ROOT, 'package.json');
  const lockPath = path.join(PROJECT_ROOT, 'package-lock.json');
  const h = crypto.createHash('sha256');
  if (fs.existsSync(pkgPath)) {
    h.update(fs.readFileSync(pkgPath));
  }
  if (fs.existsSync(lockPath)) {
    h.update(fs.readFileSync(lockPath));
  }
  return h.digest('hex');
}

export function saveDepsHash(): void {
  try {
    fs.writeFileSync(DEPS_HASH_PATH, computePackageJsonHash(), 'utf8');
  } catch {
    // non-fatal
  }
}

export function readUpdatePreferences(): UpdatePreferences {
  if (!fs.existsSync(UPDATE_CONFIG_PATH)) {
    return { autoCheckOnLaunch: true, autoApplyOnLaunch: true };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(UPDATE_CONFIG_PATH, 'utf8')) as Partial<UpdatePreferences>;
    return {
      autoCheckOnLaunch: raw.autoCheckOnLaunch !== false,
      autoApplyOnLaunch: raw.autoApplyOnLaunch !== false,
    };
  } catch {
    return { autoCheckOnLaunch: true, autoApplyOnLaunch: true };
  }
}

export function writeUpdatePreferences(prefs: Partial<UpdatePreferences>): UpdatePreferences {
  const current = readUpdatePreferences();
  const next: UpdatePreferences = {
    autoCheckOnLaunch:
      typeof prefs.autoCheckOnLaunch === 'boolean'
        ? prefs.autoCheckOnLaunch
        : current.autoCheckOnLaunch,
    autoApplyOnLaunch:
      typeof prefs.autoApplyOnLaunch === 'boolean'
        ? prefs.autoApplyOnLaunch
        : current.autoApplyOnLaunch,
  };
  fs.writeFileSync(UPDATE_CONFIG_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

async function runCmd(cmd: string, args: string[], timeoutMs = 120000): Promise<string> {
  const { stdout } = await execFileAsync(cmd, args, {
    cwd: PROJECT_ROOT,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  return (stdout || '').trim();
}

async function isGitRepository(): Promise<boolean> {
  try {
    const out = await runCmd('git', ['rev-parse', '--is-inside-work-tree'], 10000);
    return out === 'true';
  } catch {
    return false;
  }
}

async function getCurrentBranch(): Promise<string> {
  try {
    const b = await runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD'], 10000);
    if (b && b !== 'HEAD') return b;
  } catch {
    // fallback below
  }
  try {
    const sym = await runCmd('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], 10000);
    if (sym.startsWith('origin/')) return sym.slice('origin/'.length);
  } catch {
    // fallback below
  }
  return 'main';
}

export async function checkForUpdates(fetchRemote = true): Promise<UpdateStatus> {
  const checkedAt = new Date().toISOString();
  const preferences = readUpdatePreferences();
  const isRepo = await isGitRepository();

  if (!isRepo) {
    return {
      isGitRepo: false,
      remoteUrl: null,
      branch: null,
      currentCommit: null,
      currentMessage: null,
      currentDate: null,
      remoteCommit: null,
      commitsBehind: 0,
      pendingChanges: [],
      depsWillChange: false,
      dirtyTrackedFiles: 0,
      updateAvailable: false,
      checkedAt,
      preferences,
    };
  }

  let remoteUrl: string | null = null;
  try {
    remoteUrl = await runCmd('git', ['remote', 'get-url', 'origin'], 10000);
  } catch {
    remoteUrl = null;
  }

  const branch = await getCurrentBranch();
  let currentCommit: string | null = null;
  let currentMessage: string | null = null;
  let currentDate: string | null = null;

  try {
    const logLine = await runCmd('git', ['log', '-1', '--format=%h%x1f%s%x1f%cs'], 10000);
    const [h, m, d] = logLine.split('\x1f');
    currentCommit = h || null;
    currentMessage = m || null;
    currentDate = d || null;
  } catch {
    // repo may have no commits yet
  }

  let dirtyTrackedFiles = 0;
  try {
    const statusOut = await runCmd('git', ['status', '--porcelain', '--untracked-files=no'], 10000);
    dirtyTrackedFiles = statusOut ? statusOut.split('\n').filter(Boolean).length : 0;
  } catch {
    dirtyTrackedFiles = 0;
  }

  if (!remoteUrl) {
    return {
      isGitRepo: true,
      remoteUrl: null,
      branch,
      currentCommit,
      currentMessage,
      currentDate,
      remoteCommit: null,
      commitsBehind: 0,
      pendingChanges: [],
      depsWillChange: false,
      dirtyTrackedFiles,
      updateAvailable: false,
      checkedAt,
      preferences,
      error: 'Git deposunda “origin” uzak adresi tanımlı değil.',
    };
  }

  try {
    if (fetchRemote) {
      await runCmd('git', ['fetch', '--quiet', 'origin', branch], 30000);
    }
    const targetRef = `origin/${branch}`;
    const remoteCommit = await runCmd('git', ['rev-parse', '--short', targetRef], 10000);
    const countStr = await runCmd('git', ['rev-list', '--count', `HEAD..${targetRef}`], 10000);
    const commitsBehind = Number.parseInt(countStr, 10) || 0;

    let pendingChanges: Array<{ hash: string; message: string; date: string }> = [];
    let depsWillChange = false;

    if (commitsBehind > 0) {
      const logRaw = await runCmd(
        'git',
        ['log', `HEAD..${targetRef}`, '-n', '5', '--format=%h%x1f%s%x1f%cs'],
        10000,
      );
      pendingChanges = logRaw
        ? logRaw
            .split('\n')
            .filter(Boolean)
            .map((line) => {
              const [hash, message, date] = line.split('\x1f');
              return { hash: hash || '', message: message || '', date: date || '' };
            })
        : [];

      const diffOut = await runCmd('git', ['diff', '--name-only', `HEAD..${targetRef}`], 10000);
      const changedFiles = diffOut ? diffOut.split('\n').filter(Boolean) : [];
      depsWillChange = didDependenciesChange(changedFiles);
    }

    return {
      isGitRepo: true,
      remoteUrl,
      branch,
      currentCommit,
      currentMessage,
      currentDate,
      remoteCommit,
      commitsBehind,
      pendingChanges,
      depsWillChange,
      dirtyTrackedFiles,
      updateAvailable: commitsBehind > 0,
      checkedAt,
      preferences,
    };
  } catch (err) {
    return {
      isGitRepo: true,
      remoteUrl,
      branch,
      currentCommit,
      currentMessage,
      currentDate,
      remoteCommit: null,
      commitsBehind: 0,
      pendingChanges: [],
      depsWillChange: false,
      dirtyTrackedFiles,
      updateAvailable: false,
      checkedAt,
      preferences,
      error: `Uzak depo kontrol edilemedi: ${err instanceof Error ? err.message.slice(0, 200) : 'Ağ hatası'}`,
    };
  }
}

export async function connectGitRemote(rawUrl: string): Promise<UpdateStatus> {
  const safeUrl = validateGitRemoteUrl(rawUrl);
  const alreadyRepo = await isGitRepository();

  if (!alreadyRepo) {
    await runCmd('git', ['init'], 15000);
  }

  try {
    await runCmd('git', ['remote', 'get-url', 'origin'], 10000);
    await runCmd('git', ['remote', 'set-url', 'origin', safeUrl], 10000);
  } catch {
    await runCmd('git', ['remote', 'add', 'origin', safeUrl], 10000);
  }

  // Detect default branch from remote HEAD
  let branch = 'main';
  try {
    const lsOut = await runCmd('git', ['ls-remote', '--symref', 'origin', 'HEAD'], 20000);
    const match = lsOut.match(/ref:\s+refs\/heads\/([^\s]+)\s+HEAD/);
    if (match && match[1]) branch = match[1];
  } catch {
    throw new Error('GitHub deposuna erişilemedi. Depo adresini ve internet bağlantısını kontrol edin.');
  }

  await runCmd('git', ['fetch', 'origin', branch], 45000);

  // Check if local repo has no commits yet (freshly initialized from ZIP)
  let hasHead = false;
  try {
    await runCmd('git', ['rev-parse', 'HEAD'], 10000);
    hasHead = true;
  } catch {
    hasHead = false;
  }

  if (!hasHead) {
    // Safely attach working tree to remote branch without touching gitignored data/ or .local-config.json
    await runCmd('git', ['checkout', '-B', branch, '--track', `origin/${branch}`], 20000).catch(
      async () => {
        await runCmd('git', ['reset', '--hard', `origin/${branch}`], 20000);
        await runCmd('git', ['branch', '-M', branch], 10000);
        await runCmd('git', ['branch', `--set-upstream-to=origin/${branch}`, branch], 10000);
      },
    );
  }

  return checkForUpdates(false);
}

export async function applyUpdate(): Promise<{
  ok: boolean;
  fromCommit: string;
  toCommit: string;
  depsInstalled: boolean;
  rebuilt: boolean;
  willRestart: boolean;
  message: string;
}> {
  const isRepo = await isGitRepository();
  if (!isRepo) {
    throw new Error('Bu klasör henüz bir Git deposuna bağlı değil. Önce GitHub depo adresini bağlayın.');
  }

  const statusOut = await runCmd('git', ['status', '--porcelain', '--untracked-files=no'], 10000);
  if (statusOut.trim().length > 0) {
    throw new Error(
      'Yerel kaynak dosyalarda kaydedilmemiş değişiklikler var. Veri kaybını önlemek için otomatik güncelleme durduruldu (data/ ve .local-config.json bu kontrolden muaftır).',
    );
  }

  const branch = await getCurrentBranch();
  const oldHead = await runCmd('git', ['rev-parse', 'HEAD'], 10000);
  const oldShort = oldHead.slice(0, 7);

  await runCmd('git', ['fetch', 'origin', branch], 45000);
  await runCmd('git', ['pull', '--ff-only', 'origin', branch], 45000);

  const newHead = await runCmd('git', ['rev-parse', 'HEAD'], 10000);
  const newShort = newHead.slice(0, 7);

  if (oldHead === newHead) {
    return {
      ok: true,
      fromCommit: oldShort,
      toCommit: newShort,
      depsInstalled: false,
      rebuilt: false,
      willRestart: false,
      message: 'Uygulama zaten güncel.',
    };
  }

  const diffOut = await runCmd('git', ['diff', '--name-only', oldHead, newHead], 10000);
  const changedFiles = diffOut ? diffOut.split('\n').filter(Boolean) : [];
  const needInstall = didDependenciesChange(changedFiles);

  if (needInstall) {
    await runCmd('npm', ['install', '--no-audit', '--no-fund'], 180000);
    saveDepsHash();
  }

  await runCmd('npm', ['run', 'build'], 180000);

  return {
    ok: true,
    fromCommit: oldShort,
    toCommit: newShort,
    depsInstalled: needInstall,
    rebuilt: true,
    willRestart: true,
    message: needInstall
      ? `Güncellendi (${oldShort} → ${newShort}), yeni paketler kuruldu ve yeniden derlendi. Sunucu yeniden başlatılıyor...`
      : `Güncellendi (${oldShort} → ${newShort}), npm install atlandı (paketler değişmedi) ve yeniden derlendi. Sunucu yeniden başlatılıyor...`,
  };
}
