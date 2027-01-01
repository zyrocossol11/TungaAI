import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import {
  ALL_GRADE_BANDS,
  ALL_ROLES,
  ALL_TRACKS,
  DEMO_DATASET_ID,
  type ChatMessage,
  type ChatSession,
  type EditProposal,
  type GradeBand,
  type HardFilterRules,
  type PrivacyViewMode,
  type PublicStaffUser,
  type RoleType,
  type StaffAccount,
  type StaffRole,
  type StoreSchema,
  type StudentRecord,
  type TeamMember,
  type TeamRecord,
  type TeamViewRecord,
  type TrackType,
} from './src/types';
import {
  canUserAccessDataset,
  clearAllSessions,
  createSession,
  deleteSession,
  deleteSessionsForUser,
  filterStudentsByAccess,
  filterTeamsByAccess,
  getActiveOnlineUserIds,
  getSessionByToken,
  hashPassword,
  sortTeamsDescending,
  timingSafeStringEqual,
  toPublicStaffUser,
  touchSession,
  verifyPassword,
} from './server/auth';
import { applyEditProposal, chatWithAssistant } from './server/assistantEngine';
import { extractTextFromDocument } from './server/documentParser';
import {
  getActiveProvider,
  maskUrl,
  testStrataConnection,
  validateStrataBaseUrl,
} from './server/llmAdapter';
import { buildUtf8BomCsv } from './server/matchingLogic';
import {
  enqueueMatchingJob,
  getQueueStatus,
  previewMatchingBatches,
} from './server/matchingQueue';
import {
  buildRoadmapDocument,
  generateDocumentPdfBuffer,
  sanitizePdfFilename,
} from './server/pdfGenerator';
import {
  generateAnonId,
  maskApiKey,
  maskTurkishName,
  normalizeSkills,
  scrubPII,
  scrubVectorFields,
} from './server/privacy';
import { generateTeamRoadmap } from './server/roadmapEngine';
import { DEFAULT_RULES } from './server/seedData';
import {
  clearLocalStrataConfig,
  getOrAssignInstitutionCode,
  getStore,
  readLocalStrataConfig,
  replaceStore,
  saveStore,
  STORE_PATH,
  writeLocalStrataConfig,
} from './server/store';
import { buildManualTeamRecord } from './server/teamBuilder';
import { chunkRegulationText } from './server/vectorEngine';
import {
  applyUpdate,
  checkForUpdates,
  connectGitRemote,
  UPDATE_RESTART_EXIT_CODE,
  writeUpdatePreferences,
} from './server/updater';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', false);
app.use(express.json({ limit: '15mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

// In-memory undo stack for AI Assistant accepted proposals (bounded to last 30 edits)
interface UndoEntry {
  id: string;
  userId: string;
  teamId: string;
  previousTeamSnapshot: TeamRecord;
  previousUnmatchedIds: string[];
  createdAt: number;
}
const undoEntries = new Map<string, UndoEntry>();

const ADMIN_ENV_ID = 'staff_admin_env';

function getEnvAdminConfig(): { username: string; password: string } | null {
  const password = process.env.ADMIN_PASSWORD?.trim();
  if (!password) return null;
  const username = process.env.ADMIN_USERNAME?.trim() || 'Admin';
  return { username, password };
}

function resolveUserFromId(userId: string): PublicStaffUser | null {
  const store = getStore();
  const onlineIds = getActiveOnlineUserIds();
  const envAdmin = getEnvAdminConfig();

  if (userId === ADMIN_ENV_ID && envAdmin) {
    return {
      id: ADMIN_ENV_ID,
      username: envAdmin.username,
      display_name: envAdmin.username,
      role: 'admin',
      allowed_file_ids: [],
      allow_all_files: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
      is_online: true,
    };
  }

  const found = store.staff.find((s) => s.id === userId);
  if (found) return toPublicStaffUser(found, onlineIds);

  if (userId === 'staff_admin_claimed' && store.admin_username) {
    return {
      id: 'staff_admin_claimed',
      username: store.admin_username,
      display_name: store.admin_username,
      role: 'admin',
      allowed_file_ids: [],
      allow_all_files: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
      is_online: true,
    };
  }

  return null;
}

function extractBearerToken(req: Request): string | undefined {
  const authHeader = String(req.headers.authorization || '').trim();
  if (!authHeader.toLowerCase().startsWith('bearer ')) return undefined;
  return authHeader.slice(7).trim() || undefined;
}

interface AuthedRequest extends Request {
  staffUser?: PublicStaffUser;
  sessionToken?: string;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const token = extractBearerToken(req);
  const session = touchSession(token || '');
  if (!session) {
    return res.status(401).json({ error: 'Oturum süreniz doldu. Lütfen tekrar giriş yapın.' });
  }
  const user = resolveUserFromId(session.userId);
  if (!user) {
    deleteSession(token);
    return res.status(401).json({ error: 'Hesabınız aktif değil. Yönetici ile iletişime geçin.' });
  }
  // Keep persisted last_seen_at reasonably fresh for client accounts
  const store = getStore();
  const staffAcc = store.staff.find((s) => s.id === user.id);
  if (staffAcc) {
    staffAcc.last_seen_at = new Date().toISOString();
  }
  req.staffUser = user;
  req.sessionToken = token;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    if (req.staffUser?.role !== 'admin') {
      return res.status(403).json({
        error: 'Bu işlem yalnızca yönetici (Admin) hesabı tarafından yapılabilir.',
      });
    }
    next();
  });
}

function requireStaffOrAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  requireAuth(req, res, () => {
    if (req.staffUser?.role === 'student') {
      return res.status(403).json({
        error: 'Bu işlem yalnızca öğretmen, idari personel veya yönetici hesapları içindir.',
      });
    }
    next();
  });
}

function isLoopbackRequest(req: Request): boolean {
  const remote = req.socket.remoteAddress || '';
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded && String(forwarded).trim().length > 0) {
    const firstIp = String(forwarded).split(',')[0].trim();
    if (firstIp !== '127.0.0.1' && firstIp !== '::1' && firstIp !== '::ffff:127.0.0.1') {
      return false;
    }
  }
  return (
    remote === '127.0.0.1' ||
    remote === '::1' ||
    remote === '::ffff:127.0.0.1'
  );
}

function requireLoopback(req: Request, res: Response, next: NextFunction) {
  if (!isLoopbackRequest(req)) {
    return res.status(403).json({
      error:
        'Strata bağlantı ayarları güvenlik gereği yalnızca kendi bilgisayarınızdan (http://localhost:3000) değiştirilebilir.',
    });
  }
  next();
}

function sanitizeRoleList(input: unknown): RoleType[] {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[,;|/]+/)
      : [];
  const valid = new Set<RoleType>();
  for (const item of rawList) {
    const cleaned = String(item || '').trim().toLocaleLowerCase('tr-TR');
    const matched = ALL_ROLES.find((r) => r.toLocaleLowerCase('tr-TR') === cleaned);
    if (matched) valid.add(matched);
  }
  return valid.size > 0 ? Array.from(valid) : ['Araştırma'];
}

function sanitizeGradeBand(input: unknown): GradeBand {
  const val = String(input || '').trim().toLocaleLowerCase('tr-TR');
  if (val.includes('orta')) return 'Ortaokul';
  if (val.includes('lise')) return 'Lise';
  const match = ALL_GRADE_BANDS.find((g) => g.toLocaleLowerCase('tr-TR') === val);
  return match || 'Lise';
}

function sanitizeTrack(input: unknown): TrackType {
  const val = String(input || '').trim().toLocaleLowerCase('tr-TR');
  if (val.includes('bilsem') || val.includes('bi̇lsem')) return 'BİLSEM';
  if (val.includes('tübitak') || val.includes('tubitak')) return 'TÜBİTAK';
  if (val.includes('tekno')) return 'Teknofest';
  const match = ALL_TRACKS.find((t) => t.toLocaleLowerCase('tr-TR') === val);
  return match || 'Teknofest';
}

function formatStudentForClient(student: StudentRecord) {
  return {
    ...student,
    masked_name: maskTurkishName(student.private_vault.real_name),
  };
}

function buildTeamViews(
  viewMode: PrivacyViewMode,
  user: PublicStaffUser,
): {
  teams: TeamViewRecord[];
  unmatched: Array<{
    id: string;
    anon_id: string;
    display_name: string;
    masked_name: string;
    real_name?: string;
    grade_band: GradeBand;
    track: TrackType;
    role_preferences: RoleType[];
    skills: string[];
    weekly_hours: number;
    institution_code: string;
    institution_name?: string;
  }>;
} {
  const store = getStore();
  const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
  const permittedStudentIds = new Set(permittedStudents.map((s) => s.id));
  const studentMap = new Map(store.students.map((s) => [s.id, s]));
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);

  const teamsUnsorted: TeamViewRecord[] = permittedTeams.map((t) => {
    const members: TeamMember[] = t.member_ids
      .map((studentId) => {
        const s = studentMap.get(studentId);
        if (!s) return null;
        const canSeeThisMember = user.role === 'admin' || permittedStudentIds.has(studentId);
        const anonId = t.member_anon_map[studentId] || s.filter_payload.anon_id;
        const masked = canSeeThisMember ? maskTurkishName(s.private_vault.real_name) : anonId;
        const base: TeamMember = {
          student_id: s.id,
          anon_id: anonId,
          assigned_role: t.roles[studentId] || s.filter_payload.role_preferences[0] || 'Üye',
          masked_name: masked,
          display_name:
            viewMode === 'anon' || !canSeeThisMember
              ? anonId
              : viewMode === 'local'
                ? s.private_vault.real_name
                : masked,
          institution_code: s.filter_payload.institution_code,
          grade_band: s.filter_payload.grade_band,
          skills: s.filter_payload.skills,
          weekly_hours: s.filter_payload.weekly_hours,
        };
        if (viewMode === 'local' && canSeeThisMember) {
          base.real_name = s.private_vault.real_name;
          base.email = s.private_vault.email;
          base.phone = s.private_vault.phone;
          base.institution_name = s.private_vault.institution_name;
        }
        return base;
      })
      .filter((m): m is TeamMember => m !== null);

    return {
      id: t.id,
      job_id: t.job_id,
      team_name: t.team_name,
      project_title: t.project_title,
      project_purpose: t.project_purpose,
      project_topic: t.project_topic,
      track: t.track,
      grade_band: t.grade_band,
      shared_vision_score: t.shared_vision_score,
      status: t.status,
      rationale: t.rationale,
      rag_titles: t.rag_titles,
      created_at: t.created_at,
      updated_at: t.updated_at,
      members,
      roadmap: t.roadmap,
    };
  });

  // Always sort teams from %100 descending
  const teams = sortTeamsDescending(teamsUnsorted);

  const assignedSet = new Set<string>();
  for (const t of store.teams) {
    for (const id of t.member_ids) assignedSet.add(id);
  }

  const unmatched =
    user.role === 'student'
      ? []
      : permittedStudents
          .filter((s) => !assignedSet.has(s.id))
    .map((s) => {
      const masked = maskTurkishName(s.private_vault.real_name);
      return {
        id: s.id,
        anon_id: s.filter_payload.anon_id,
        display_name:
          viewMode === 'anon'
            ? s.filter_payload.anon_id
            : viewMode === 'local'
              ? s.private_vault.real_name
              : masked,
        masked_name: masked,
        ...(viewMode === 'local'
          ? {
              real_name: s.private_vault.real_name,
              institution_name: s.private_vault.institution_name,
            }
          : {}),
        grade_band: s.filter_payload.grade_band,
        track: s.filter_payload.track,
        role_preferences: s.filter_payload.role_preferences,
        skills: s.filter_payload.skills,
        weekly_hours: s.filter_payload.weekly_hours,
        institution_code: s.filter_payload.institution_code,
      };
    });

  return { teams, unmatched };
}

// ------------------------------------------------------------------
// Staff Authentication & First-Run Admin Setup
// ------------------------------------------------------------------

app.get('/api/auth/status', (req: AuthedRequest, res) => {
  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const hasClaimedAdmin = Boolean(store.admin_credential_hash && store.admin_username);
  const needsSetup = !envAdmin && !hasClaimedAdmin;

  const token = extractBearerToken(req);
  const session = getSessionByToken(token);
  const user = session ? resolveUserFromId(session.userId) : null;

  res.json({
    needsSetup,
    adminUsesEnv: Boolean(envAdmin),
    authenticated: Boolean(user),
    user,
  });
});

app.post('/api/auth/setup-admin', (req, res) => {
  const envAdmin = getEnvAdminConfig();
  const store = getStore();
  if (envAdmin || store.admin_credential_hash) {
    return res.status(409).json({
      error: 'Yönetici hesabı zaten tanımlanmış. Lütfen giriş yapın.',
    });
  }

  const username = String(req.body?.username || 'Admin').trim();
  const password = String(req.body?.password || '');

  if (username.length < 2 || username.length > 48) {
    return res.status(400).json({ error: 'Kullanıcı adı 2–48 karakter arasında olmalıdır.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'Şifre en az 6 karakter olmalıdır.' });
  }

  store.admin_username = username;
  store.admin_credential_hash = hashPassword(password);
  saveStore(store);

  const session = createSession({
    id: 'staff_admin_claimed',
    username,
    display_name: username,
    role: 'admin',
  });

  res.status(201).json({
    token: session.token,
    user: resolveUserFromId(session.userId),
  });
});

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ error: 'Kullanıcı adı ve şifre zorunludur.' });
  }

  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const lowerInput = username.toLocaleLowerCase('tr-TR');

  // 1. Check process.env Admin override (highest priority)
  if (
    envAdmin &&
    envAdmin.username.toLocaleLowerCase('tr-TR') === lowerInput &&
    timingSafeStringEqual(password, envAdmin.password)
  ) {
    const session = createSession({
      id: ADMIN_ENV_ID,
      username: envAdmin.username,
      display_name: envAdmin.username,
      role: 'admin',
    });
    return res.json({ token: session.token, user: resolveUserFromId(session.userId) });
  }

  // 2. Check claimed fallback Admin hash (when env override is unset)
  if (
    !envAdmin &&
    store.admin_username &&
    store.admin_credential_hash &&
    store.admin_username.toLocaleLowerCase('tr-TR') === lowerInput &&
    verifyPassword(password, store.admin_credential_hash)
  ) {
    const session = createSession({
      id: 'staff_admin_claimed',
      username: store.admin_username,
      display_name: store.admin_username,
      role: 'admin',
    });
    return res.json({ token: session.token, user: resolveUserFromId(session.userId) });
  }

  // 3. Check staff (client/admin) accounts in store
  const account = store.staff.find(
    (s) => s.username.toLocaleLowerCase('tr-TR') === lowerInput,
  );
  if (account && verifyPassword(password, account.password_hash)) {
    account.last_seen_at = new Date().toISOString();
    saveStore(store);
    const session = createSession({
      id: account.id,
      username: account.username,
      display_name: account.display_name,
      role: account.role,
    });
    const onlineIds = getActiveOnlineUserIds();
    return res.json({ token: session.token, user: toPublicStaffUser(account, onlineIds) });
  }

  return res.status(401).json({ error: 'Kullanıcı adı veya şifre hatalı.' });
});

app.post('/api/auth/logout', (req: AuthedRequest, res) => {
  const token = extractBearerToken(req);
  const session = getSessionByToken(token);
  if (session) {
    const store = getStore();
    const acc = store.staff.find((s) => s.id === session.userId);
    if (acc) {
      // Mark offline immediately
      acc.last_seen_at = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      saveStore(store);
    }
  }
  deleteSession(token);
  res.json({ ok: true });
});

app.post('/api/auth/heartbeat', requireAuth, (req: AuthedRequest, res) => {
  const user = req.staffUser!;
  const store = getStore();
  const acc = store.staff.find((s) => s.id === user.id);
  if (acc) {
    acc.last_seen_at = new Date().toISOString();
  }
  res.json({ ok: true, user: resolveUserFromId(user.id) });
});

// ------------------------------------------------------------------
// Admin Panel: Staff Accounts, Presence, File Permissions & Cloud Backup
// ------------------------------------------------------------------

app.get('/api/admin/staff', requireAdmin, (_req, res) => {
  const store = getStore();
  const onlineIds = getActiveOnlineUserIds();
  const staff = store.staff.map((s) => toPublicStaffUser(s, onlineIds));
  const datasets = [
    {
      id: DEMO_DATASET_ID,
      label: 'Yerleşik / Manuel Öğrenci Kayıtları',
      count: store.students.filter((stu) => {
        const inImported = store.imported_files.some((f) => f.student_ids.includes(stu.id));
        return !inImported;
      }).length,
    },
    ...store.imported_files.map((f) => ({
      id: f.id,
      label: f.file_name,
      count: f.count,
      imported_at: f.imported_at,
    })),
  ];

  const studentsSummary = store.students.map((s) => ({
    id: s.id,
    real_name: s.private_vault.real_name,
    anon_id: s.filter_payload.anon_id,
    grade_band: s.filter_payload.grade_band,
    track: s.filter_payload.track,
  }));

  res.json({ staff, datasets, students: studentsSummary });
});

app.post('/api/admin/staff', requireAdmin, (req, res) => {
  const username = String(req.body?.username || '').trim();
  const displayName = String(req.body?.display_name || username).trim();
  const password = String(req.body?.password || '');
  const requestedRole = String(req.body?.role || 'client').trim();
  const role: StaffRole = requestedRole === 'student' ? 'student' : 'client';
  const linkedStudentId =
    role === 'student' && req.body?.linked_student_id
      ? String(req.body.linked_student_id).trim() || undefined
      : undefined;
  const allowAllFiles = role === 'student' ? false : Boolean(req.body?.allow_all_files);
  const allowedFileIds =
    role === 'student'
      ? []
      : Array.isArray(req.body?.allowed_file_ids)
        ? req.body.allowed_file_ids.map((x: unknown) => String(x))
        : [];

  if (username.length < 2 || username.length > 48) {
    return res.status(400).json({ error: 'Kullanıcı adı 2–48 karakter olmalıdır.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: 'Şifre en az 4 karakter olmalıdır.' });
  }

  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const lower = username.toLocaleLowerCase('tr-TR');
  if (
    envAdmin?.username.toLocaleLowerCase('tr-TR') === lower ||
    store.admin_username?.toLocaleLowerCase('tr-TR') === lower ||
    store.staff.some((s) => s.username.toLocaleLowerCase('tr-TR') === lower)
  ) {
    return res.status(409).json({ error: 'Bu kullanıcı adı zaten kullanımda.' });
  }

  const now = new Date().toISOString();
  const account: StaffAccount = {
    id: `staff_${crypto.randomBytes(4).toString('hex')}`,
    username,
    display_name: displayName.slice(0, 80) || username,
    role,
    linked_student_id: linkedStudentId,
    password_hash: hashPassword(password),
    allowed_file_ids: allowedFileIds,
    allow_all_files: allowAllFiles,
    created_at: now,
    updated_at: now,
  };

  store.staff.push(account);
  saveStore(store);

  res.status(201).json({
    staffMember: toPublicStaffUser(account, getActiveOnlineUserIds()),
  });
});

app.put('/api/admin/staff/:staffId', requireAdmin, (req, res) => {
  const store = getStore();
  const account = store.staff.find((s) => s.id === req.params.staffId);
  if (!account) {
    return res.status(404).json({ error: 'Hesap bulunamadı.' });
  }

  if (typeof req.body?.display_name === 'string' && req.body.display_name.trim()) {
    account.display_name = req.body.display_name.trim().slice(0, 80);
  }
  if (req.body?.role === 'student' || req.body?.role === 'client') {
    account.role = req.body.role;
    if (account.role === 'student') {
      account.allow_all_files = false;
      account.allowed_file_ids = [];
    }
  }
  if (req.body?.linked_student_id !== undefined) {
    account.linked_student_id = String(req.body.linked_student_id || '').trim() || undefined;
  }
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 4) {
      return res.status(400).json({ error: 'Yeni şifre en az 4 karakter olmalıdır.' });
    }
    account.password_hash = hashPassword(req.body.password);
  }
  if (account.role !== 'student') {
    if (typeof req.body?.allow_all_files === 'boolean') {
      account.allow_all_files = req.body.allow_all_files;
    }
    if (Array.isArray(req.body?.allowed_file_ids)) {
      account.allowed_file_ids = req.body.allowed_file_ids.map((x: unknown) => String(x));
    }
  }
  account.updated_at = new Date().toISOString();
  saveStore(store);

  res.json({
    staffMember: toPublicStaffUser(account, getActiveOnlineUserIds()),
  });
});

app.post('/api/admin/staff/:staffId/grant-all', requireAdmin, (req, res) => {
  const store = getStore();
  const account = store.staff.find((s) => s.id === req.params.staffId);
  if (!account) {
    return res.status(404).json({ error: 'Personel hesabı bulunamadı.' });
  }
  account.allow_all_files = true;
  account.allowed_file_ids = [
    DEMO_DATASET_ID,
    ...store.imported_files.map((f) => f.id),
  ];
  account.updated_at = new Date().toISOString();
  saveStore(store);

  res.json({
    ok: true,
    staffMember: toPublicStaffUser(account, getActiveOnlineUserIds()),
  });
});

app.delete('/api/admin/staff/:staffId', requireAdmin, (req, res) => {
  const store = getStore();
  const id = req.params.staffId;
  const before = store.staff.length;
  store.staff = store.staff.filter((s) => s.id !== id);
  if (store.staff.length === before) {
    return res.status(404).json({ error: 'Personel hesabı bulunamadı.' });
  }
  deleteSessionsForUser(id);
  saveStore(store);
  res.json({ ok: true });
});

app.get('/api/admin/backup-payload', requireAdmin, (_req, res) => {
  const store = getStore();
  const onlineIds = getActiveOnlineUserIds();

  // Strictly ANONYMIZED cloud snapshot: ZERO private_vault PII leaves this server!
  const datasetByStudentId = new Map<string, string>();
  for (const f of store.imported_files) {
    for (const sid of f.student_ids) {
      datasetByStudentId.set(sid, f.file_name);
    }
  }

  const candidates = store.students.map((s) => ({
    anonId: s.filter_payload.anon_id,
    gradeBand: s.filter_payload.grade_band,
    track: s.filter_payload.track,
    institutionCode: s.filter_payload.institution_code,
    weeklyHours: s.filter_payload.weekly_hours,
    rolePreferences: s.filter_payload.role_preferences.slice(0, 8),
    skills: s.filter_payload.skills.slice(0, 24),
    datasetLabel: datasetByStudentId.get(s.id) || 'Yerleşik Havuz',
  }));

  const teams = store.teams.map((t) => {
    const memberCodes: string[] = [];
    const memberRoles: Record<string, string> = {};
    for (const mid of t.member_ids) {
      const stu = store.students.find((s) => s.id === mid);
      const code = t.member_anon_map[mid] || stu?.filter_payload.anon_id || mid;
      memberCodes.push(code);
      memberRoles[code] = t.roles[mid] || 'Üye';
    }
    return {
      teamId: t.id,
      teamName: t.team_name,
      track: t.track,
      gradeBand: t.grade_band,
      sharedVisionScore: t.shared_vision_score,
      status: t.status,
      rationale: scrubPII(t.rationale || '').cleaned.slice(0, 4000),
      memberCodes,
      memberRoles,
      roadmapSummary: t.roadmap ? scrubPII(t.roadmap.summary || '').cleaned.slice(0, 4000) : undefined,
      competitionName: t.roadmap?.competition_name,
    };
  });

  const presence = store.staff.map((s) => ({
    staffId: s.id,
    displayName: s.display_name,
    role: s.role,
    isOnline: onlineIds.has(s.id),
  }));

  res.json({
    workspaceLabel: 'Tunga AI Çalışma Alanı',
    candidates,
    teams,
    presence,
  });
});

// Full Encrypted Cross-Computer Workspace Vault (encrypted client-side with AES-256-GCM before Firestore upload)
app.get('/api/sync/export-vault', requireAdmin, (_req, res) => {
  const store = getStore();
  res.json({
    vaultPayload: {
      version: store.version,
      admin_username: store.admin_username,
      admin_credential_hash: store.admin_credential_hash,
      staff: store.staff,
      students: store.students,
      imported_files: store.imported_files,
      regulations: store.regulations,
      rules: store.rules,
      teams: store.teams,
      unmatched_student_ids: store.unmatched_student_ids,
      institution_codes: store.institution_codes,
      chat_sessions: store.chat_sessions,
      generated_docs: store.generated_docs,
      jobs: [],
    },
    summaryHint: `${store.students.length} öğrenci · ${store.teams.length} takım · ${store.staff.length} hesap`,
  });
});

app.post('/api/sync/restore-vault', (req: AuthedRequest, res) => {
  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const hasClaimedAdmin = Boolean(store.admin_credential_hash && store.admin_username);
  const needsSetup = !envAdmin && !hasClaimedAdmin;

  // Allow restore either during initial setup on a fresh computer OR by an authenticated Admin
  if (!needsSetup) {
    const token = extractBearerToken(req);
    const session = getSessionByToken(token);
    const user = session ? resolveUserFromId(session.userId) : null;
    if (!user || user.role !== 'admin') {
      return res.status(403).json({
        error: 'Mevcut çalışma alanının üzerine geri yükleme yalnızca yönetici tarafından yapılabilir.',
      });
    }
  }

  const candidate = req.body?.vaultPayload as Partial<StoreSchema> | undefined;
  if (!candidate || typeof candidate !== 'object' || !Array.isArray(candidate.students)) {
    return res.status(400).json({ error: 'Geçersiz veya bozuk yedek paketi.' });
  }

  const restored = replaceStore({
    version: Number(candidate.version) || 1,
    students: candidate.students,
    imported_files: Array.isArray(candidate.imported_files) ? candidate.imported_files : [],
    regulations: Array.isArray(candidate.regulations) ? candidate.regulations : store.regulations,
    rules: candidate.rules || store.rules,
    teams: Array.isArray(candidate.teams) ? candidate.teams : [],
    unmatched_student_ids: Array.isArray(candidate.unmatched_student_ids)
      ? candidate.unmatched_student_ids
      : [],
    jobs: [],
    institution_codes: candidate.institution_codes || {},
    staff: Array.isArray(candidate.staff) ? candidate.staff : [],
    chat_sessions: Array.isArray(candidate.chat_sessions) ? candidate.chat_sessions : [],
    generated_docs: Array.isArray(candidate.generated_docs) ? candidate.generated_docs : [],
    admin_username: candidate.admin_username,
    admin_credential_hash: candidate.admin_credential_hash,
  });

  clearAllSessions();

  res.json({
    ok: true,
    restoredAdminUsername: restored.admin_username || envAdmin?.username || 'Admin',
    counts: {
      students: restored.students.length,
      teams: restored.teams.length,
      staff: restored.staff.length,
    },
  });
});

// ------------------------------------------------------------------
// Health & Settings (Settings Admin-only)
// ------------------------------------------------------------------

app.get('/api/health', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const provider = getActiveProvider();
  const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);

  res.json({
    ok: true,
    mode: provider.mode,
    providerLabel: provider.providerLabel,
    model: provider.model,
    maskedStrataUrl: user.role === 'admin' ? provider.maskedStrataUrl : null,
    storagePath: user.role === 'admin' ? STORE_PATH : '',
    queue: getQueueStatus(),
    counts: {
      students: permittedStudents.length,
      teams: permittedTeams.length,
      approvedTeams: permittedTeams.filter((t) => t.status === 'approved').length,
      regulations: store.regulations.length,
    },
    isLoopbackRequest: isLoopbackRequest(req),
  });
});

app.get('/api/settings', requireAdmin, (req, res) => {
  const provider = getActiveProvider();
  const local = readLocalStrataConfig();
  res.json({
    mode: provider.mode,
    strata: {
      enabled: Boolean(local?.enabled),
      baseUrl: local?.baseUrl || '',
      model: local?.model || '',
      hasApiKey: Boolean(local?.apiKey),
      maskedApiKey: local?.apiKey ? maskApiKey(local.apiKey) : '',
      sendUnmasked: Boolean(local?.sendUnmasked),
      updatedAt: local?.updatedAt || null,
    },
    geminiAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
    isLoopbackRequest: isLoopbackRequest(req),
    storagePath: STORE_PATH,
  });
});

app.post('/api/settings/test-strata', requireAdmin, requireLoopback, async (req, res) => {
  try {
    const existing = readLocalStrataConfig();
    const rawBaseUrl = String(req.body?.baseUrl || existing?.baseUrl || '').trim();
    const inputKey = String(req.body?.apiKey || '').trim();
    const apiKey =
      inputKey && !inputKey.includes('••••') ? inputKey : existing?.apiKey || '';

    const result = await testStrataConnection(rawBaseUrl, apiKey);

    const sendUnmasked =
      req.body?.sendUnmasked !== undefined
        ? Boolean(req.body.sendUnmasked)
        : Boolean(existing?.sendUnmasked);

    writeLocalStrataConfig({
      enabled: true,
      baseUrl: result.baseUrl,
      model: result.detectedModel,
      apiKey,
      sendUnmasked,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      baseUrl: result.baseUrl,
      maskedUrl: maskUrl(result.baseUrl),
      models: result.models,
      detectedModel: result.detectedModel,
      maskedApiKey: result.maskedKey,
      message: `Bağlantı başarılı! Model otomatik algılandı: ${result.detectedModel}`,
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Strata bağlantı testi başarısız.',
    });
  }
});

app.put('/api/settings/strata', requireAdmin, requireLoopback, (req, res) => {
  try {
    const existing = readLocalStrataConfig();
    const baseUrl = validateStrataBaseUrl(String(req.body?.baseUrl || existing?.baseUrl || ''));
    const model = String(req.body?.model || existing?.model || '').trim();
    const rawKey = String(req.body?.apiKey || '').trim();
    const apiKey =
      rawKey && !rawKey.includes('••••') ? rawKey : existing?.apiKey || '';

    if (!apiKey) {
      return res.status(400).json({
        error: 'Lütfen geçerli bir Strata API anahtarı (sk-strata-...) girin.',
      });
    }

    const sendUnmasked =
      req.body?.sendUnmasked !== undefined
        ? Boolean(req.body.sendUnmasked)
        : Boolean(existing?.sendUnmasked);

    writeLocalStrataConfig({
      enabled: true,
      baseUrl,
      model,
      apiKey,
      sendUnmasked,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      strata: {
        enabled: true,
        baseUrl,
        model,
        hasApiKey: true,
        maskedApiKey: maskApiKey(apiKey),
        sendUnmasked,
        updatedAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Ayarlar kaydedilemedi.',
    });
  }
});

app.post('/api/settings/clear-strata', requireAdmin, requireLoopback, (_req, res) => {
  clearLocalStrataConfig();
  const provider = getActiveProvider();
  res.json({ ok: true, mode: provider.mode, providerLabel: provider.providerLabel });
});

// ------------------------------------------------------------------
// Auto-Update (Admin & Loopback-only Git updater)
// ------------------------------------------------------------------

app.get('/api/update/status', requireAdmin, requireLoopback, async (req, res) => {
  try {
    const fetchRemote = String(req.query.fetch || '1') !== '0';
    const status = await checkForUpdates(fetchRemote);
    res.json(status);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Güncelleme durumu alınamadı.',
    });
  }
});

app.put('/api/update/preferences', requireAdmin, requireLoopback, (req, res) => {
  try {
    const prefs = writeUpdatePreferences({
      autoCheckOnLaunch: req.body?.autoCheckOnLaunch,
      autoApplyOnLaunch: req.body?.autoApplyOnLaunch,
    });
    res.json({ ok: true, preferences: prefs });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Güncelleme tercihleri kaydedilemedi.',
    });
  }
});

app.post('/api/update/connect-repo', requireAdmin, requireLoopback, async (req, res) => {
  try {
    const repoUrl = String(req.body?.repoUrl || '').trim();
    const status = await connectGitRemote(repoUrl);
    res.json({ ok: true, status });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Depo bağlanamadı.',
    });
  }
});

app.post('/api/update/apply', requireAdmin, requireLoopback, async (_req, res) => {
  try {
    const result = await applyUpdate();
    res.json(result);
    if (result.willRestart) {
      setTimeout(() => {
        process.exit(UPDATE_RESTART_EXIT_CODE);
      }, 600);
    }
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Güncelleme uygulanamadı.',
    });
  }
});

// ------------------------------------------------------------------
// Students (RBAC-filtered)
// ------------------------------------------------------------------

app.get('/api/students', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser!);
  res.json({
    students: permitted.map(formatStudentForClient),
    demoCount: permitted.filter((s) => s.is_demo).length,
  });
});

app.get('/api/students/imports', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const files =
    user.role === 'admin' || user.allow_all_files
      ? store.imported_files
      : store.imported_files.filter((f) => canUserAccessDataset(user, f.id));
  res.json({ importedFiles: files });
});

app.delete('/api/students/imports/:importId', requireAdmin, (req, res) => {
  const store = getStore();
  const importId = String(req.params.importId || '').trim();
  const record = store.imported_files.find((f) => f.id === importId);
  if (!record) {
    return res.status(404).json({ error: 'İçe aktarılan dosya kaydı bulunamadı.' });
  }

  const removeSet = new Set(record.student_ids);
  const beforeStudents = store.students.length;
  store.students = store.students.filter((s) => !removeSet.has(s.id));
  const removedStudents = beforeStudents - store.students.length;

  store.teams = store.teams
    .map((t) => ({
      ...t,
      member_ids: t.member_ids.filter((mid) => !removeSet.has(mid)),
    }))
    .filter((t) => t.member_ids.length > 0);
  store.unmatched_student_ids = store.unmatched_student_ids.filter(
    (uid) => !removeSet.has(uid),
  );
  store.imported_files = store.imported_files.filter((f) => f.id !== importId);
  for (const s of store.staff) {
    s.allowed_file_ids = s.allowed_file_ids.filter((fid) => fid !== importId);
  }

  saveStore(store);
  res.json({
    ok: true,
    removedStudents,
    remainingStudents: store.students.length,
  });
});

app.post('/api/students', requireStaffOrAdmin, (req: AuthedRequest, res) => {
  try {
    const body = req.body || {};
    const realName = String(body.real_name || '').replace(/\s+/g, ' ').trim();
    if (!realName) {
      return res.status(400).json({ error: 'Öğrenci adı soyadı zorunludur.' });
    }
    const kvkkConsent = Boolean(body.kvkk_consent);
    if (!kvkkConsent) {
      return res.status(400).json({ error: 'KVKK aydınlatma ve onay kutusu işaretlenmelidir.' });
    }

    const store = getStore();
    const usedAnon = new Set(store.students.map((s) => s.filter_payload.anon_id));
    const institutionName = String(body.institution_name || '').trim();
    const rawFields = {
      project_idea: String(body.project_idea || '').trim(),
      problem_interest: String(body.problem_interest || '').trim(),
      team_expectation: String(body.team_expectation || '').trim(),
      portfolio_summary: String(body.portfolio_summary || '').trim(),
    };
    const { scrubbed, warnings } = scrubVectorFields(rawFields, {
      realName,
      institutionName,
    });
    const now = new Date().toISOString();

    const record: StudentRecord = {
      id: `stu_${crypto.randomBytes(4).toString('hex')}`,
      is_demo: false,
      created_at: now,
      updated_at: now,
      private_vault: {
        real_name: realName,
        email: String(body.email || '').trim(),
        phone: String(body.phone || '').trim(),
        institution_name: institutionName,
        kvkk_consent_at: now,
      },
      filter_payload: {
        anon_id: generateAnonId(usedAnon),
        role_preferences: sanitizeRoleList(body.role_preferences),
        skills: normalizeSkills(body.skills || []),
        grade_band: sanitizeGradeBand(body.grade_band),
        track: sanitizeTrack(body.track),
        institution_code: getOrAssignInstitutionCode(store, institutionName),
        weekly_hours: Math.max(1, Math.min(40, Number(body.weekly_hours) || 6)),
      },
      vector_text_fields: scrubbed,
      raw_vector_text_fields: rawFields,
      pii_warnings: warnings,
      vector_ready: Boolean(
        scrubbed.project_idea || scrubbed.problem_interest || scrubbed.portfolio_summary,
      ),
    };

    store.students.unshift(record);
    saveStore(store);
    res.status(201).json({ student: formatStudentForClient(record) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Öğrenci eklenemedi.' });
  }
});

app.put('/api/students/:id', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser!);
  if (!permitted.some((s) => s.id === req.params.id)) {
    return res.status(403).json({ error: 'Bu öğrenci kaydını düzenleme yetkiniz yok.' });
  }

  const idx = store.students.findIndex((s) => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Öğrenci bulunamadı.' });

  const body = req.body || {};
  const existing = store.students[idx];
  const realName = String(body.real_name ?? existing.private_vault.real_name).replace(/\s+/g, ' ').trim();
  const institutionName = String(body.institution_name ?? existing.private_vault.institution_name).trim();

  const rawFields = {
    project_idea: String(body.project_idea ?? existing.raw_vector_text_fields?.project_idea ?? existing.vector_text_fields.project_idea).trim(),
    problem_interest: String(body.problem_interest ?? existing.raw_vector_text_fields?.problem_interest ?? existing.vector_text_fields.problem_interest).trim(),
    team_expectation: String(body.team_expectation ?? existing.raw_vector_text_fields?.team_expectation ?? existing.vector_text_fields.team_expectation).trim(),
    portfolio_summary: String(body.portfolio_summary ?? existing.raw_vector_text_fields?.portfolio_summary ?? existing.vector_text_fields.portfolio_summary).trim(),
  };

  const { scrubbed, warnings } = scrubVectorFields(rawFields, { realName, institutionName });
  const now = new Date().toISOString();

  const updated: StudentRecord = {
    ...existing,
    is_demo: false,
    updated_at: now,
    private_vault: {
      real_name: realName,
      email: String(body.email ?? existing.private_vault.email).trim(),
      phone: String(body.phone ?? existing.private_vault.phone).trim(),
      institution_name: institutionName,
      kvkk_consent_at: existing.private_vault.kvkk_consent_at || now,
    },
    filter_payload: {
      ...existing.filter_payload,
      role_preferences: body.role_preferences
        ? sanitizeRoleList(body.role_preferences)
        : existing.filter_payload.role_preferences,
      skills: body.skills !== undefined
        ? normalizeSkills(body.skills)
        : existing.filter_payload.skills,
      grade_band: body.grade_band
        ? sanitizeGradeBand(body.grade_band)
        : existing.filter_payload.grade_band,
      track: body.track ? sanitizeTrack(body.track) : existing.filter_payload.track,
      institution_code: getOrAssignInstitutionCode(store, institutionName),
      weekly_hours:
        body.weekly_hours !== undefined
          ? Math.max(1, Math.min(40, Number(body.weekly_hours) || 6))
          : existing.filter_payload.weekly_hours,
    },
    vector_text_fields: scrubbed,
    raw_vector_text_fields: rawFields,
    pii_warnings: warnings,
    vector_ready: Boolean(
      scrubbed.project_idea || scrubbed.problem_interest || scrubbed.portfolio_summary,
    ),
  };

  store.students[idx] = updated;
  saveStore(store);
  res.json({ student: formatStudentForClient(updated) });
});

app.delete('/api/students/:id', requireAdmin, (req, res) => {
  const store = getStore();
  const id = req.params.id;
  const before = store.students.length;
  store.students = store.students.filter((s) => s.id !== id);
  if (store.students.length === before) {
    return res.status(404).json({ error: 'Öğrenci bulunamadı.' });
  }
  store.teams = store.teams
    .map((t) => ({
      ...t,
      member_ids: t.member_ids.filter((mid) => mid !== id),
    }))
    .filter((t) => t.member_ids.length > 0);
  store.unmatched_student_ids = store.unmatched_student_ids.filter((uid) => uid !== id);
  store.imported_files = store.imported_files
    .map((f) => {
      const nextIds = f.student_ids.filter((sid) => sid !== id);
      return { ...f, student_ids: nextIds, count: nextIds.length };
    })
    .filter((f) => f.student_ids.length > 0);
  saveStore(store);
  res.json({ ok: true });
});

app.post('/api/students/:id/document', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
  try {
    const store = getStore();
    const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser!);
    if (!permitted.some((s) => s.id === req.params.id)) {
      return res.status(403).json({ error: 'Bu öğrenci kaydına erişim yetkiniz yok.' });
    }
    const student = store.students.find((s) => s.id === req.params.id);
    if (!student) return res.status(404).json({ error: 'Öğrenci bulunamadı.' });

    let extractedText = '';
    let fileName = 'portfolyo.txt';

    if (req.file) {
      const parsed = await extractTextFromDocument(req.file.buffer, req.file.originalname);
      extractedText = parsed.text;
      fileName = parsed.fileName;
    } else if (req.body?.text) {
      extractedText = String(req.body.text).trim();
    } else {
      return res.status(400).json({ error: 'Lütfen bir PDF/DOCX/TXT dosyası yükleyin veya metin girin.' });
    }

    const trimmed = extractedText.replace(/\s+/g, ' ').trim().slice(0, 1800);
    const { cleaned, warnings } = scrubPII(trimmed, {
      realName: student.private_vault.real_name,
      institutionName: student.private_vault.institution_name,
    });

    student.raw_vector_text_fields = {
      ...(student.raw_vector_text_fields || student.vector_text_fields),
      portfolio_summary: trimmed,
    };
    student.vector_text_fields = {
      ...student.vector_text_fields,
      portfolio_summary: cleaned,
    };
    student.pii_warnings = Array.from(new Set([...student.pii_warnings, ...warnings]));
    student.portfolio_file_name = fileName;
    student.vector_ready = true;
    student.updated_at = new Date().toISOString();

    saveStore(store);
    res.json({
      student: formatStudentForClient(student),
      extractedLength: trimmed.length,
      warnings,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Belge işlenemedi.' });
  }
});

app.delete('/api/students/:id/document', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser!);
  if (!permitted.some((s) => s.id === req.params.id)) {
    return res.status(403).json({ error: 'Bu öğrenci kaydına erişim yetkiniz yok.' });
  }
  const student = store.students.find((s) => s.id === req.params.id);
  if (!student) return res.status(404).json({ error: 'Öğrenci bulunamadı.' });

  const nextRawFields = {
    ...(student.raw_vector_text_fields || student.vector_text_fields),
    portfolio_summary: '',
  };
  const { scrubbed, warnings } = scrubVectorFields(nextRawFields, {
    realName: student.private_vault.real_name,
    institutionName: student.private_vault.institution_name,
  });

  delete student.portfolio_file_name;
  student.raw_vector_text_fields = nextRawFields;
  student.vector_text_fields = scrubbed;
  student.pii_warnings = warnings;
  student.vector_ready = Boolean(
    scrubbed.project_idea || scrubbed.problem_interest || scrubbed.portfolio_summary,
  );
  student.updated_at = new Date().toISOString();

  saveStore(store);
  res.json({ student: formatStudentForClient(student) });
});

app.post('/api/students/import', requireStaffOrAdmin, (req: AuthedRequest, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      return res.status(400).json({ error: 'İçe aktarılacak geçerli satır bulunamadı.' });
    }

    const rawFileName = String(req.body?.file_name || '').trim();
    const safeFileName = rawFileName
      ? path.basename(rawFileName.replace(/\\/g, '/')).slice(0, 140) || 'ice-aktarim.csv'
      : 'ice-aktarim.csv';

    const store = getStore();
    const usedAnon = new Set(store.students.map((s) => s.filter_payload.anon_id));
    const now = new Date().toISOString();
    const createdStudentIds: string[] = [];
    let importedCount = 0;
    let totalPiiWarnings = 0;

    for (const row of rows) {
      const realName = String(row?.real_name || '').replace(/\s+/g, ' ').trim();
      if (!realName) continue;
      const institutionName = String(row?.institution_name || '').trim();
      const rawFields = {
        project_idea: String(row?.project_idea || '').trim(),
        problem_interest: String(row?.problem_interest || '').trim(),
        team_expectation: String(row?.team_expectation || '').trim(),
        portfolio_summary: String(row?.portfolio_summary || '').trim(),
      };
      const { scrubbed, warnings } = scrubVectorFields(rawFields, {
        realName,
        institutionName,
      });
      totalPiiWarnings += warnings.length;

      const studentId = `stu_${crypto.randomBytes(4).toString('hex')}`;
      createdStudentIds.push(studentId);

      store.students.push({
        id: studentId,
        is_demo: false,
        created_at: now,
        updated_at: now,
        private_vault: {
          real_name: realName,
          email: String(row?.email || '').trim(),
          phone: String(row?.phone || '').trim(),
          institution_name: institutionName,
          kvkk_consent_at: now,
        },
        filter_payload: {
          anon_id: generateAnonId(usedAnon),
          role_preferences: sanitizeRoleList(row?.role_preferences),
          skills: normalizeSkills(row?.skills || ''),
          grade_band: sanitizeGradeBand(row?.grade_band),
          track: sanitizeTrack(row?.track),
          institution_code: getOrAssignInstitutionCode(store, institutionName),
          weekly_hours: Math.max(1, Math.min(40, Number(row?.weekly_hours) || 6)),
        },
        vector_text_fields: scrubbed,
        raw_vector_text_fields: rawFields,
        pii_warnings: warnings,
        vector_ready: true,
      });
      importedCount++;
    }

    let importedFile = null;
    if (importedCount > 0) {
      const importId = `imp_${crypto.randomBytes(4).toString('hex')}`;
      importedFile = {
        id: importId,
        file_name: safeFileName,
        imported_at: now,
        student_ids: createdStudentIds,
        count: importedCount,
      };
      store.imported_files.unshift(importedFile);

      // Grant uploader immediate access to their own imported file
      if (req.staffUser?.role === 'client') {
        const uploader = store.staff.find((s) => s.id === req.staffUser!.id);
        if (uploader && !uploader.allowed_file_ids.includes(importId)) {
          uploader.allowed_file_ids.push(importId);
        }
      }
    }

    saveStore(store);
    res.status(201).json({
      ok: true,
      importedCount,
      totalPiiWarnings,
      totalStudents: store.students.length,
      importedFile,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'CSV içe aktarım hatası.' });
  }
});

app.get('/api/students/:id/payload-preview', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser!);
  if (!permitted.some((s) => s.id === req.params.id)) {
    return res.status(403).json({ error: 'Bu öğrenci kaydına erişim yetkiniz yok.' });
  }
  const student = store.students.find((s) => s.id === req.params.id);
  if (!student) return res.status(404).json({ error: 'Öğrenci bulunamadı.' });
  const { scrubbed, warnings } = scrubVectorFields(student.vector_text_fields, {
    realName: student.private_vault.real_name,
    institutionName: student.private_vault.institution_name,
  });
  res.json({
    id: student.id,
    masked_name: maskTurkishName(student.private_vault.real_name),
    private_vault: student.private_vault,
    filter_payload: student.filter_payload,
    vector_text_fields: scrubbed,
    pii_warnings: Array.from(new Set([...student.pii_warnings, ...warnings])),
  });
});

// ------------------------------------------------------------------
// Regulations (RAG chunks 500-800 chars)
// ------------------------------------------------------------------

app.get('/api/regulations', requireAuth, (_req, res) => {
  const store = getStore();
  res.json({ regulations: store.regulations });
});

app.post('/api/regulations', requireAuth, upload.single('file'), async (req, res) => {
  try {
    let text = '';
    let sourceFileName: string | undefined;

    if (req.file) {
      const extracted = await extractTextFromDocument(req.file.buffer, req.file.originalname);
      text = extracted.text;
      sourceFileName = extracted.fileName;
    } else if (req.body?.text) {
      text = String(req.body.text).trim();
    }

    if (!text) {
      return res.status(400).json({ error: 'Yönetmelik metni boş olamaz. Dosya yükleyin veya metin yapıştırın.' });
    }

    const title = String(req.body?.title || sourceFileName || 'Yeni Yönetmelik').trim();
    const trackRaw = String(req.body?.track || 'Genel').trim();
    const track: TrackType | 'Genel' =
      trackRaw === 'Genel' ? 'Genel' : sanitizeTrack(trackRaw);

    const regId = `reg_${crypto.randomBytes(4).toString('hex')}`;
    const chunks = chunkRegulationText(regId, text, 500, 800);

    const doc = {
      id: regId,
      title,
      track,
      source_file_name: sourceFileName,
      is_template: false,
      created_at: new Date().toISOString(),
      char_count: text.length,
      chunks,
    };

    const store = getStore();
    store.regulations.unshift(doc);
    saveStore(store);
    res.status(201).json({ regulation: doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Yönetmelik eklenemedi.' });
  }
});

app.delete('/api/regulations/:id', requireAdmin, (req, res) => {
  const store = getStore();
  const before = store.regulations.length;
  store.regulations = store.regulations.filter((r) => r.id !== req.params.id);
  if (store.regulations.length === before) {
    return res.status(404).json({ error: 'Yönetmelik bulunamadı.' });
  }
  saveStore(store);
  res.json({ ok: true });
});

// ------------------------------------------------------------------
// Rules
// ------------------------------------------------------------------

app.get('/api/rules', requireAuth, (_req, res) => {
  res.json({ rules: getStore().rules });
});

app.put('/api/rules', requireAdmin, (req, res) => {
  const store = getStore();
  const b = req.body || {};
  const minSize = Math.max(2, Math.min(6, Number(b.min_team_size ?? store.rules.min_team_size) || 2));
  const maxSize = Math.max(minSize, Math.min(8, Number(b.max_team_size ?? store.rules.max_team_size) || 4));
  const rules: HardFilterRules = {
    min_team_size: minSize,
    max_team_size: maxSize,
    same_grade_band: Boolean(b.same_grade_band ?? store.rules.same_grade_band),
    same_institution: Boolean(b.same_institution ?? store.rules.same_institution),
    require_complementary_roles: Boolean(
      b.require_complementary_roles ?? store.rules.require_complementary_roles,
    ),
    match_track: Boolean(b.match_track ?? store.rules.match_track),
    advisor_required: Boolean(b.advisor_required ?? store.rules.advisor_required),
    batch_size: Math.max(6, Math.min(25, Number(b.batch_size ?? store.rules.batch_size) || 18)),
  };
  store.rules = rules;
  saveStore(store);
  res.json({ rules });
});

// ------------------------------------------------------------------
// Matching Engine (Sequential 1-Thread Queue)
// ------------------------------------------------------------------

app.get('/api/matching/preview', requireStaffOrAdmin, (_req, res) => {
  res.json({
    batches: previewMatchingBatches(),
    provider: getActiveProvider(),
    queue: getQueueStatus(),
  });
});

app.post('/api/matching/run', requireStaffOrAdmin, (_req, res) => {
  try {
    const job = enqueueMatchingJob();
    res.status(202).json({ job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Eşleştirme başlatılamadı.' });
  }
});

app.get('/api/matching/jobs', requireStaffOrAdmin, (_req, res) => {
  const store = getStore();
  res.json({ jobs: store.jobs, queue: getQueueStatus() });
});

app.get('/api/matching/jobs/:jobId', requireAuth, (req, res) => {
  const store = getStore();
  const job = store.jobs.find((j) => j.id === req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Eşleştirme işi bulunamadı.' });
  res.json({ job, queue: getQueueStatus() });
});

// ------------------------------------------------------------------
// Teams (Always sorted %100 -> %0 descending) & Lazy Roadmap Generator
// ------------------------------------------------------------------

app.get('/api/teams', requireAuth, (req: AuthedRequest, res) => {
  const viewParam = String(req.query.view || 'masked');
  const viewMode: PrivacyViewMode =
    viewParam === 'anon' || viewParam === 'local' ? viewParam : 'masked';
  res.json({
    view: viewMode,
    ...buildTeamViews(viewMode, req.staffUser!),
  });
});

app.post('/api/teams/manual', requireStaffOrAdmin, (req: AuthedRequest, res) => {
  try {
    const store = getStore();
    const user = req.staffUser!;
    const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
    const body = req.body || {};

    const { team, autoPickedCount } = buildManualTeamRecord({
      store,
      permittedStudents,
      input: {
        team_name: typeof body.team_name === 'string' ? body.team_name : undefined,
        member_ids: Array.isArray(body.member_ids) ? body.member_ids : undefined,
        roles: body.roles && typeof body.roles === 'object' ? body.roles : undefined,
        project_title: typeof body.project_title === 'string' ? body.project_title : undefined,
        project_purpose: typeof body.project_purpose === 'string' ? body.project_purpose : undefined,
        project_topic: typeof body.project_topic === 'string' ? body.project_topic : undefined,
        track: body.track ? sanitizeTrack(body.track) : undefined,
        grade_band: body.grade_band ? sanitizeGradeBand(body.grade_band) : undefined,
        auto_approve: Boolean(body.auto_approve),
      },
    });

    saveStore(store);
    const viewMode: PrivacyViewMode =
      body.view === 'anon' || body.view === 'local' ? body.view : 'masked';
    res.status(201).json({
      ok: true,
      createdTeamId: team.id,
      autoPickedCount,
      ...buildTeamViews(viewMode, user),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Takım oluşturulamadı.' });
  }
});

app.patch('/api/teams/:teamId', requireStaffOrAdmin, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
  if (!permittedTeams.some((t) => t.id === req.params.teamId)) {
    return res.status(403).json({ error: 'Bu takım üzerinde düzenleme yetkiniz yok.' });
  }

  const team = store.teams.find((t) => t.id === req.params.teamId);
  if (!team) return res.status(404).json({ error: 'Takım bulunamadı.' });

  const action = String(req.body?.action || '');
  const now = new Date().toISOString();

  if (action === 'set_status') {
    const status = req.body?.status;
    if (status === 'approved' || status === 'hold' || status === 'proposed') {
      team.status = status;
      team.updated_at = now;
    } else {
      return res.status(400).json({ error: 'Geçersiz takım durumu.' });
    }
  } else if (action === 'remove_member') {
    const studentId = String(req.body?.student_id || '');
    team.member_ids = team.member_ids.filter((id) => id !== studentId);
    delete team.roles[studentId];
    if (!store.unmatched_student_ids.includes(studentId)) {
      store.unmatched_student_ids.push(studentId);
    }
    team.updated_at = now;
  } else if (action === 'add_member') {
    const studentId = String(req.body?.student_id || '');
    const role = String(req.body?.role || 'Araştırma').trim();
    const student = store.students.find((s) => s.id === studentId);
    if (!student) return res.status(404).json({ error: 'Öğrenci bulunamadı.' });
    for (const other of store.teams) {
      if (other.id !== team.id) {
        other.member_ids = other.member_ids.filter((id) => id !== studentId);
        delete other.roles[studentId];
      }
    }
    if (!team.member_ids.includes(studentId)) {
      team.member_ids.push(studentId);
    }
    team.roles[studentId] = role;
    team.member_anon_map[studentId] = student.filter_payload.anon_id;
    store.unmatched_student_ids = store.unmatched_student_ids.filter((id) => id !== studentId);
    team.updated_at = now;
  } else if (action === 'rename') {
    const name = String(req.body?.team_name || '').trim();
    if (name) {
      team.team_name = name;
      team.updated_at = now;
    }
  } else if (action === 'update_project') {
    if (typeof req.body?.team_name === 'string' && req.body.team_name.trim()) {
      team.team_name = req.body.team_name.trim().slice(0, 120);
    }
    if (typeof req.body?.project_title === 'string') {
      team.project_title = req.body.project_title.trim().slice(0, 180);
    }
    if (typeof req.body?.project_purpose === 'string') {
      team.project_purpose = req.body.project_purpose.trim().slice(0, 800);
    }
    if (typeof req.body?.project_topic === 'string') {
      team.project_topic = req.body.project_topic.trim().slice(0, 300);
    }
    team.updated_at = now;
  } else {
    return res.status(400).json({ error: 'Desteklenmeyen takım işlemi.' });
  }

  saveStore(store);
  const viewMode: PrivacyViewMode =
    req.body?.view === 'anon' || req.body?.view === 'local' ? req.body.view : 'masked';
  res.json({ ok: true, ...buildTeamViews(viewMode, user) });
});

app.post('/api/teams/:teamId/roadmap', requireStaffOrAdmin, async (req: AuthedRequest, res) => {
  try {
    const store = getStore();
    const user = req.staffUser!;
    const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
    if (!permittedTeams.some((t) => t.id === req.params.teamId)) {
      return res.status(403).json({ error: 'Bu takım için yol haritası oluşturma yetkiniz yok.' });
    }

    const team = store.teams.find((t) => t.id === req.params.teamId);
    if (!team) return res.status(404).json({ error: 'Takım bulunamadı.' });
    if (team.status !== 'approved') {
      return res.status(400).json({
        error: 'Süreden tasarruf etmek için yol haritası yalnızca onaylanan takımlar için üretilir.',
      });
    }

    const competitionName = String(req.body?.competition_name || team.roadmap?.competition_name || team.track).trim();
    const category = String(req.body?.category || team.roadmap?.category || team.grade_band).trim();
    const customNotes = String(req.body?.custom_notes || '').trim();

    const studentsById = new Map(store.students.map((s) => [s.id, s]));
    const roadmap = await generateTeamRoadmap({
      team,
      studentsById,
      competitionName,
      category,
      customNotes,
    });

    team.roadmap = roadmap;
    team.updated_at = new Date().toISOString();
    saveStore(store);

    const viewMode: PrivacyViewMode =
      req.body?.view === 'anon' || req.body?.view === 'local' ? req.body.view : 'masked';
    res.json({ ok: true, roadmap, ...buildTeamViews(viewMode, user) });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Yol haritası oluşturulamadı.',
    });
  }
});

app.get('/api/teams/:teamId/roadmap/pdf', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const store = getStore();
    const user = req.staffUser!;
    const viewParam = String(req.query.view || 'masked');
    const viewMode: PrivacyViewMode =
      viewParam === 'anon' || viewParam === 'local' ? viewParam : 'masked';
    const { teams } = buildTeamViews(viewMode, user);
    const teamView = teams.find((t) => t.id === req.params.teamId);
    if (!teamView) {
      return res.status(404).json({ error: 'Takım bulunamadı veya erişim yetkiniz yok.' });
    }
    if (!teamView.roadmap) {
      return res.status(400).json({ error: 'Bu takım için henüz oluşturulmuş yol haritası yok.' });
    }

    const docRecord = buildRoadmapDocument(teamView, teamView.roadmap, user.id);
    const pdfBuffer = await generateDocumentPdfBuffer(docRecord);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${sanitizePdfFilename(docRecord.file_name)}"`,
    );
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'PDF oluşturulamadı.' });
  }
});

app.get('/api/teams/export', requireAuth, (req: AuthedRequest, res) => {
  const modeParam = String(req.query.mode || 'masked');
  const mode: PrivacyViewMode =
    modeParam === 'anon' || modeParam === 'local' ? modeParam : 'masked';
  const { teams, unmatched } = buildTeamViews(mode, req.staffUser!);

  const statusLabel = (s: string) =>
    s === 'approved' ? 'Onaylandı' : s === 'hold' ? 'Beklemede' : 'Öneri';

  const headers =
    mode === 'local'
      ? [
          'Takım Adı',
          'Durum',
          'Kategori',
          'Kademe',
          'Uyum %',
          'Anonim Kod',
          'Maskeli Ad',
          'Gerçek Ad',
          'Rol',
          'E-posta',
          'Telefon',
          'Kurum',
          'Gerekçe',
        ]
      : [
          'Takım Adı',
          'Durum',
          'Kategori',
          'Kademe',
          'Uyum %',
          'Anonim Kod',
          mode === 'masked' ? 'Maskeli Ad' : 'Aday Kimliği',
          'Rol',
          'Kurum Kodu',
          'Gerekçe',
        ];

  const rows: Array<Array<unknown>> = [];
  for (const t of teams) {
    for (const m of t.members) {
      if (mode === 'local') {
        rows.push([
          t.team_name,
          statusLabel(t.status),
          t.track,
          t.grade_band,
          t.shared_vision_score,
          m.anon_id,
          m.masked_name,
          m.real_name || '',
          m.assigned_role,
          m.email || '',
          m.phone || '',
          m.institution_name || m.institution_code,
          t.rationale,
        ]);
      } else {
        rows.push([
          t.team_name,
          statusLabel(t.status),
          t.track,
          t.grade_band,
          t.shared_vision_score,
          m.anon_id,
          mode === 'masked' ? m.masked_name : m.anon_id,
          m.assigned_role,
          m.institution_code,
          t.rationale,
        ]);
      }
    }
  }

  for (const u of unmatched) {
    if (mode === 'local') {
      rows.push([
        'Açıkta Kalan',
        'Beklemede',
        u.track,
        u.grade_band,
        '',
        u.anon_id,
        u.masked_name,
        u.real_name || '',
        u.role_preferences.join(' / '),
        '',
        '',
        u.institution_name || u.institution_code,
        'Henüz bir takıma atanmadı',
      ]);
    } else {
      rows.push([
        'Açıkta Kalan',
        'Beklemede',
        u.track,
        u.grade_band,
        '',
        u.anon_id,
        mode === 'masked' ? u.masked_name : u.anon_id,
        u.role_preferences.join(' / '),
        u.institution_code,
        'Henüz bir takıma atanmadı',
      ]);
    }
  }

  const csv = buildUtf8BomCsv(headers, rows);
  const fileSuffix = mode === 'local' ? 'gercek-isimli' : mode === 'masked' ? 'maskeli' : 'anonim';
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="takim-eslesmeleri-${fileSuffix}.csv"`,
  );
  res.send(csv);
});

// ------------------------------------------------------------------
// Direct AI Assistant (Per-Account Chat History + Proposal Popup + PDF)
// ------------------------------------------------------------------

function createWelcomeMessage(user: PublicStaffUser, studentCount: number, teamCount: number): ChatMessage {
  const scopeText =
    user.role === 'student'
      ? `kayıtlı olduğunuz ${teamCount} takımı inceleyebilir, projeniz ve rapor şablonlarınız hakkında rehberlik ve PDF çıktı alabilirsiniz.`
      : `erişim izniniz olan ${studentCount} öğrenci ve ${teamCount} takımı inceleyip proje, rol veya yol haritası düzenleme önerileri ile PDF raporlar hazırlayabilirim. Ham öğrenci kayıtları ise güvenlik gereği kilitlidir.`;
  return {
    id: `welcome_${crypto.randomBytes(3).toString('hex')}`,
    role: 'assistant',
    content: `Merhaba ${user.display_name}! Ben Tunga AI Asistan. Normal bir sohbet asistanı olarak her konuda destek olabilirim; ayrıca ${scopeText}`,
    created_at: new Date().toISOString(),
  };
}

app.get('/api/assistant/sessions', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const sessionsList = store.chat_sessions
    .filter((s) => s.user_id === user.id)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  res.json({ sessions: sessionsList });
});

app.post('/api/assistant/sessions', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
  const now = new Date().toISOString();
  const title = String(req.body?.title || 'Yeni Sohbet').trim().slice(0, 80) || 'Yeni Sohbet';

  const newSession: ChatSession = {
    id: `chat_${crypto.randomBytes(5).toString('hex')}`,
    user_id: user.id,
    title,
    created_at: now,
    updated_at: now,
    messages: [createWelcomeMessage(user, permittedStudents.length, permittedTeams.length)],
  };

  store.chat_sessions.unshift(newSession);
  // Keep per-user sessions bounded to latest 30
  const userSessions = store.chat_sessions.filter((s) => s.user_id === user.id);
  if (userSessions.length > 30) {
    const keepIds = new Set(userSessions.slice(0, 30).map((s) => s.id));
    store.chat_sessions = store.chat_sessions.filter(
      (s) => s.user_id !== user.id || keepIds.has(s.id),
    );
  }
  saveStore(store);
  res.status(201).json({ session: newSession });
});

app.delete('/api/assistant/sessions/:sessionId', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const target = store.chat_sessions.find((s) => s.id === req.params.sessionId);
  if (!target) return res.status(404).json({ error: 'Sohbet bulunamadı.' });
  if (target.user_id !== user.id) {
    return res.status(403).json({ error: 'Bu sohbet geçmişini silme yetkiniz yok.' });
  }
  store.chat_sessions = store.chat_sessions.filter((s) => s.id !== req.params.sessionId);
  saveStore(store);
  res.json({ ok: true });
});

app.post('/api/assistant/proposal-status', requireAuth, (req: AuthedRequest, res) => {
  const store = getStore();
  const user = req.staffUser!;
  const sessionId = String(req.body?.session_id || '');
  const messageId = String(req.body?.message_id || '');
  const status = req.body?.status as ChatMessage['proposal_status'];
  const systemNote = typeof req.body?.system_note === 'string' ? req.body.system_note.trim() : '';

  const session = store.chat_sessions.find(
    (s) => s.id === sessionId && s.user_id === user.id,
  );
  if (session) {
    const msg = session.messages.find((m) => m.id === messageId);
    if (msg && status) {
      msg.proposal_status = status;
    }
    if (systemNote) {
      session.messages.push({
        id: `sys_${crypto.randomBytes(4).toString('hex')}`,
        role: 'assistant',
        content: systemNote,
        created_at: new Date().toISOString(),
      });
    }
    session.updated_at = new Date().toISOString();
    saveStore(store);
  }
  res.json({ ok: true, session: session || null });
});

app.post('/api/assistant/chat', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const message = String(req.body?.message || '').trim();
    if (!message) {
      return res.status(400).json({ error: 'Mesaj boş olamaz.' });
    }
    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id.trim() : '';
    const history = Array.isArray(req.body?.history)
      ? req.body.history
          .filter((h: unknown) => h && typeof h === 'object')
          .map((h: { role?: string; content?: string }) => ({
            role: h.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            content: String(h.content || '').slice(0, 1200),
          }))
      : [];

    const reviseContext =
      req.body?.revise_context && typeof req.body.revise_context === 'object'
        ? (req.body.revise_context as EditProposal)
        : null;

    const store = getStore();
    const user = req.staffUser!;
    const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
    const permittedTeams = sortTeamsDescending(
      filterTeamsByAccess(store.teams, store.students, store.imported_files, user),
    );

    const result = await chatWithAssistant({
      message,
      history,
      reviseContext,
      user,
      permittedStudents,
      permittedTeams,
      rules: store.rules,
    });

    let docRef = null;
    if (result.document) {
      store.generated_docs.unshift(result.document);
      if (store.generated_docs.length > 80) {
        store.generated_docs = store.generated_docs.slice(0, 80);
      }
      docRef = {
        id: result.document.id,
        title: result.document.title,
        file_name: result.document.file_name,
        doc_type: result.document.doc_type,
        team_id: result.document.team_id,
        created_at: result.document.created_at,
      };
    }

    const now = new Date().toISOString();
    const userMsg: ChatMessage = {
      id: `u_${crypto.randomBytes(4).toString('hex')}`,
      role: 'user',
      content: message,
      created_at: now,
    };
    const assistantMsg: ChatMessage = {
      id: `a_${crypto.randomBytes(4).toString('hex')}`,
      role: 'assistant',
      content: result.reply,
      created_at: new Date().toISOString(),
      proposal: result.proposal,
      proposal_status: result.proposal ? 'pending' : undefined,
      document_ref: docRef,
    };

    let activeSession = sessionId
      ? store.chat_sessions.find((s) => s.id === sessionId && s.user_id === user.id)
      : undefined;

    if (!activeSession) {
      activeSession = {
        id: `chat_${crypto.randomBytes(5).toString('hex')}`,
        user_id: user.id,
        title: message.slice(0, 52),
        created_at: now,
        updated_at: now,
        messages: [
          createWelcomeMessage(user, permittedStudents.length, permittedTeams.length),
          userMsg,
          assistantMsg,
        ],
      };
      store.chat_sessions.unshift(activeSession);
    } else {
      if (activeSession.title === 'Yeni Sohbet') {
        activeSession.title = message.slice(0, 52);
      }
      activeSession.messages.push(userMsg, assistantMsg);
      activeSession.updated_at = new Date().toISOString();
    }

    saveStore(store);

    res.json({
      reply: result.reply,
      proposal: result.proposal,
      document_ref: docRef,
      provider: result.provider,
      session: activeSession,
      userMessageId: userMsg.id,
      assistantMessageId: assistantMsg.id,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Asistan yanıt üretemedi.',
    });
  }
});

app.get('/api/documents/:docId/pdf', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const store = getStore();
    const user = req.staffUser!;
    const docRecord = store.generated_docs.find((d) => d.id === req.params.docId);
    if (!docRecord) {
      return res.status(404).json({ error: 'PDF belgesi bulunamadı.' });
    }
    if (docRecord.user_id !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Bu belgeyi indirme yetkiniz yok.' });
    }

    const pdfBuffer = await generateDocumentPdfBuffer(docRecord);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${sanitizePdfFilename(docRecord.file_name)}"`,
    );
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'PDF dosyası oluşturulamadı.' });
  }
});

app.post('/api/assistant/apply', requireStaffOrAdmin, async (req: AuthedRequest, res) => {
  try {
    const proposal = req.body?.proposal as EditProposal | undefined;
    if (!proposal || typeof proposal !== 'object') {
      return res.status(400).json({ error: 'Uygulanacak öneri bulunamadı.' });
    }

    const store = getStore();
    const user = req.staffUser!;
    const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
    const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
    const previousUnmatchedIds = [...store.unmatched_student_ids];

    const applied = applyEditProposal(
      store,
      proposal,
      new Set(permittedTeams.map((t) => t.id)),
      new Set(permittedStudents.map((s) => s.id)),
      user.role,
    );

    if (!applied.ok || !applied.previousTeamSnapshot || !applied.team) {
      return res.status(400).json({ error: applied.error || 'Değişiklik uygulanamadı.' });
    }

    let roadmapRegenerated = false;
    if (applied.shouldRegenerateRoadmap && applied.team.status === 'approved') {
      const studentsById = new Map(store.students.map((s) => [s.id, s]));
      const roadmap = await generateTeamRoadmap({
        team: applied.team,
        studentsById,
        competitionName:
          applied.competitionNameOverride ||
          applied.team.roadmap?.competition_name ||
          applied.team.track,
        category: applied.team.roadmap?.category || applied.team.grade_band,
        customNotes: applied.customNotesOverride,
      });
      applied.team.roadmap = roadmap;
      applied.team.updated_at = new Date().toISOString();
      roadmapRegenerated = true;
    }

    const undoId = `undo_${crypto.randomBytes(5).toString('hex')}`;
    undoEntries.set(undoId, {
      id: undoId,
      userId: user.id,
      teamId: applied.team.id,
      previousTeamSnapshot: applied.previousTeamSnapshot,
      previousUnmatchedIds,
      createdAt: Date.now(),
    });
    if (undoEntries.size > 30) {
      const oldestKey = undoEntries.keys().next().value;
      if (oldestKey) undoEntries.delete(oldestKey);
    }

    const sessionId = typeof req.body?.session_id === 'string' ? req.body.session_id : '';
    const messageId = typeof req.body?.message_id === 'string' ? req.body.message_id : '';
    if (sessionId) {
      const session = store.chat_sessions.find(
        (s) => s.id === sessionId && s.user_id === user.id,
      );
      if (session) {
        const msg = session.messages.find((m) => m.id === messageId);
        if (msg) msg.proposal_status = 'accepted';
        session.messages.push({
          id: `sys_${crypto.randomBytes(4).toString('hex')}`,
          role: 'assistant',
          content: roadmapRegenerated
            ? `Değişiklik uygulandı ve yol haritası yeni proje bilgilerine göre güncellendi: ${proposal.summary}`
            : `Değişiklik uygulandı: ${proposal.summary}`,
          created_at: new Date().toISOString(),
        });
        session.updated_at = new Date().toISOString();
      }
    }

    saveStore(store);
    const viewMode: PrivacyViewMode =
      req.body?.view === 'anon' || req.body?.view === 'local' ? req.body.view : 'masked';
    res.json({
      ok: true,
      undoId,
      roadmapRegenerated,
      ...buildTeamViews(viewMode, user),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Değişiklik uygulanamadı.' });
  }
});

app.post('/api/assistant/undo', requireStaffOrAdmin, (req: AuthedRequest, res) => {
  const undoId = String(req.body?.undoId || '').trim();
  const entry = undoEntries.get(undoId);
  if (!entry) {
    return res.status(404).json({ error: 'Geri alınacak değişiklik bulunamadı veya süresi doldu.' });
  }
  if (entry.userId !== req.staffUser!.id && req.staffUser!.role !== 'admin') {
    return res.status(403).json({ error: 'Bu değişikliği geri alma yetkiniz yok.' });
  }

  const store = getStore();
  const idx = store.teams.findIndex((t) => t.id === entry.teamId);
  if (idx !== -1) {
    store.teams[idx] = entry.previousTeamSnapshot;
  }
  store.unmatched_student_ids = entry.previousUnmatchedIds;
  undoEntries.delete(undoId);
  saveStore(store);

  const viewMode: PrivacyViewMode =
    req.body?.view === 'anon' || req.body?.view === 'local' ? req.body.view : 'masked';
  res.json({
    ok: true,
    ...buildTeamViews(viewMode, req.staffUser!),
  });
});

// ------------------------------------------------------------------
// Clear demo/all students (Admin only)
// ------------------------------------------------------------------

app.post('/api/data/clear-students', requireAdmin, (req, res) => {
  const onlyDemo = Boolean(req.body?.onlyDemo);
  const store = getStore();
  if (onlyDemo) {
    const removedIds = new Set(store.students.filter((s) => s.is_demo).map((s) => s.id));
    store.students = store.students.filter((s) => !s.is_demo);
    store.teams = store.teams
      .map((t) => ({
        ...t,
        member_ids: t.member_ids.filter((id) => !removedIds.has(id)),
      }))
      .filter((t) => t.member_ids.length > 0);
    store.unmatched_student_ids = store.unmatched_student_ids.filter((id) => !removedIds.has(id));
    store.imported_files = store.imported_files
      .map((f) => {
        const nextIds = f.student_ids.filter((sid) => !removedIds.has(sid));
        return { ...f, student_ids: nextIds, count: nextIds.length };
      })
      .filter((f) => f.student_ids.length > 0);
  } else {
    store.students = [];
    store.imported_files = [];
    store.teams = [];
    store.unmatched_student_ids = [];
    store.institution_codes = {};
  }
  saveStore(store);
  res.json({ ok: true, remainingStudents: store.students.length });
});

app.post('/api/data/reset-rules', requireAdmin, (_req, res) => {
  const store = getStore();
  store.rules = { ...DEFAULT_RULES };
  saveStore(store);
  res.json({ rules: store.rules });
});

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (err && err.message) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: 'Beklenmeyen sunucu hatası.' });
});

// ------------------------------------------------------------------
// Vite Dev Middleware / Static Production Serving
// ------------------------------------------------------------------

async function startServer() {
  getStore();

  const distDir = path.resolve(process.cwd(), 'dist');
  const serveStatic = isProduction || fs.existsSync(path.join(distDir, 'index.html'));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (serveStatic) {
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'API uç noktası bulunamadı.' });
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    const provider = getActiveProvider();
    console.log(
      `[Tunga AI] Sunucu çalışıyor: http://localhost:${PORT} (Mod: ${provider.providerLabel})`,
    );
  });
}

startServer().catch((err) => {
  console.error('Sunucu başlatma hatası:', err);
  process.exit(1);
});
