import fs from 'node:fs';
import path from 'node:path';
import type { LocalStrataConfig, StoreSchema } from '../src/types';
import { buildSeedStore, DEFAULT_RULES } from './seedData';

const PROJECT_ROOT = path.resolve(process.cwd());
export const DATA_DIR = path.join(PROJECT_ROOT, 'data');
export const STORE_PATH = path.join(DATA_DIR, 'store.json');
export const LOCAL_CONFIG_PATH = path.join(PROJECT_ROOT, '.local-config.json');

function ensureInsideRoot(targetPath: string, baseDir: string): string {
  const resolved = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error('Geçersiz dosya yolu.');
  }
  return resolved;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const safePath = ensureInsideRoot(filePath, PROJECT_ROOT);
  const dir = path.dirname(safePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${safePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, safePath);
}

let cachedStore: StoreSchema | null = null;

export function getStore(): StoreSchema {
  if (cachedStore) return cachedStore;

  ensureInsideRoot(STORE_PATH, DATA_DIR);
  if (!fs.existsSync(STORE_PATH)) {
    const seeded = buildSeedStore();
    atomicWriteJson(STORE_PATH, seeded);
    cachedStore = seeded;
    return cachedStore;
  }

  try {
    const raw = fs.readFileSync(STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as StoreSchema;
    cachedStore = {
      version: parsed.version || 1,
      students: Array.isArray(parsed.students) ? parsed.students : [],
      imported_files: Array.isArray(parsed.imported_files) ? parsed.imported_files : [],
      regulations: Array.isArray(parsed.regulations) ? parsed.regulations : [],
      rules: { ...DEFAULT_RULES, ...(parsed.rules || {}) },
      teams: Array.isArray(parsed.teams) ? parsed.teams : [],
      unmatched_student_ids: Array.isArray(parsed.unmatched_student_ids) ? parsed.unmatched_student_ids : [],
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      institution_codes: parsed.institution_codes || {},
      staff: Array.isArray(parsed.staff) ? parsed.staff : [],
      admin_username: typeof parsed.admin_username === 'string' ? parsed.admin_username : undefined,
      admin_credential_hash:
        typeof parsed.admin_credential_hash === 'string' ? parsed.admin_credential_hash : undefined,
    };
    return cachedStore;
  } catch {
    const backupPath = `${STORE_PATH}.corrupt.${Date.now()}.bak`;
    try {
      fs.copyFileSync(STORE_PATH, backupPath);
    } catch {
      // ignore backup failure
    }
    const seeded = buildSeedStore();
    atomicWriteJson(STORE_PATH, seeded);
    cachedStore = seeded;
    return cachedStore;
  }
}

export function saveStore(store: StoreSchema): void {
  cachedStore = store;
  atomicWriteJson(STORE_PATH, store);
}

export function getOrAssignInstitutionCode(store: StoreSchema, institutionName: string): string {
  const key = (institutionName || '').replace(/\s+/g, ' ').trim();
  if (!key) return 'Kurum_Belirsiz';
  if (store.institution_codes[key]) return store.institution_codes[key];
  const existingCount = Object.keys(store.institution_codes).length;
  const code =
    existingCount < 26
      ? `Kurum_${String.fromCharCode(65 + existingCount)}`
      : `Kurum_${existingCount + 1}`;
  store.institution_codes[key] = code;
  return code;
}

export function readLocalStrataConfig(): LocalStrataConfig | null {
  ensureInsideRoot(LOCAL_CONFIG_PATH, PROJECT_ROOT);
  if (!fs.existsSync(LOCAL_CONFIG_PATH)) return null;
  try {
    const raw = fs.readFileSync(LOCAL_CONFIG_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStrataConfig>;
    if (!parsed.baseUrl) return null;
    return {
      enabled: Boolean(parsed.enabled),
      baseUrl: String(parsed.baseUrl).trim(),
      model: String(parsed.model || '').trim(),
      apiKey: String(parsed.apiKey || '').trim(),
      sendUnmasked: Boolean(parsed.sendUnmasked),
      updatedAt: parsed.updatedAt || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export function writeLocalStrataConfig(config: LocalStrataConfig): void {
  atomicWriteJson(LOCAL_CONFIG_PATH, config);
}

export function clearLocalStrataConfig(): void {
  ensureInsideRoot(LOCAL_CONFIG_PATH, PROJECT_ROOT);
  if (fs.existsSync(LOCAL_CONFIG_PATH)) {
    fs.unlinkSync(LOCAL_CONFIG_PATH);
  }
}
