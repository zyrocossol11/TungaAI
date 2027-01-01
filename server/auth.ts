import crypto from 'node:crypto';
import {
  DEMO_DATASET_ID,
  type ImportedFileRecord,
  type PublicStaffUser,
  type StaffAccount,
  type StaffRole,
  type StudentRecord,
  type TeamRecord,
} from '../src/types';

export interface SessionInfo {
  token: string;
  userId: string;
  username: string;
  displayName: string;
  role: StaffRole;
  createdAt: number;
  expiresAt: number;
  lastSeenAt: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const ONLINE_WINDOW_MS = 90 * 1000; // 90 seconds

const sessions = new Map<string, SessionInfo>();

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!password || !storedHash || !storedHash.startsWith('scrypt:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a || '', 'utf8');
  const bufB = Buffer.from(b || '', 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function isStaffOnline(lastSeenAt?: string | number, nowMs = Date.now()): boolean {
  if (!lastSeenAt) return false;
  const ts = typeof lastSeenAt === 'number' ? lastSeenAt : Date.parse(lastSeenAt);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= ONLINE_WINDOW_MS;
}

export function createSession(user: {
  id: string;
  username: string;
  display_name: string;
  role: StaffRole;
}): SessionInfo {
  const now = Date.now();
  const token = crypto.randomBytes(32).toString('hex');
  const info: SessionInfo = {
    token,
    userId: user.id,
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    lastSeenAt: now,
  };
  sessions.set(token, info);
  return info;
}

export function getSessionByToken(token: string | undefined): SessionInfo | null {
  if (!token) return null;
  const info = sessions.get(token);
  if (!info) return null;
  if (Date.now() > info.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return info;
}

export function touchSession(token: string): SessionInfo | null {
  const info = getSessionByToken(token);
  if (!info) return null;
  info.lastSeenAt = Date.now();
  return info;
}

export function deleteSession(token: string | undefined): void {
  if (token) sessions.delete(token);
}

export function deleteSessionsForUser(userId: string): void {
  for (const [token, info] of sessions.entries()) {
    if (info.userId === userId) {
      sessions.delete(token);
    }
  }
}

export function getActiveOnlineUserIds(nowMs = Date.now()): Set<string> {
  const online = new Set<string>();
  for (const [token, info] of sessions.entries()) {
    if (nowMs > info.expiresAt) {
      sessions.delete(token);
      continue;
    }
    if (nowMs - info.lastSeenAt <= ONLINE_WINDOW_MS) {
      online.add(info.userId);
    }
  }
  return online;
}

export function clearAllSessions(): void {
  sessions.clear();
}

export function normalizeTurkishName(name: string): string {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('tr-TR');
}

export function toPublicStaffUser(
  account: StaffAccount,
  onlineIds?: Set<string>,
): PublicStaffUser {
  const isOnline =
    (onlineIds ? onlineIds.has(account.id) : false) || isStaffOnline(account.last_seen_at);
  return {
    id: account.id,
    username: account.username,
    display_name: account.display_name,
    role: account.role,
    linked_student_id: account.linked_student_id,
    allowed_file_ids: Array.isArray(account.allowed_file_ids) ? account.allowed_file_ids : [],
    allow_all_files: Boolean(account.allow_all_files),
    created_at: account.created_at,
    updated_at: account.updated_at,
    last_seen_at: account.last_seen_at,
    is_online: isOnline,
  };
}

export function findMatchedStudentForUser(
  students: StudentRecord[],
  user: Pick<PublicStaffUser, 'role' | 'linked_student_id' | 'display_name' | 'username'>,
): StudentRecord | null {
  if (user.role !== 'student') return null;
  if (user.linked_student_id) {
    const byId = students.find((s) => s.id === user.linked_student_id);
    if (byId) return byId;
  }
  const targetDisplay = normalizeTurkishName(user.display_name);
  const targetUsername = normalizeTurkishName(user.username);
  return (
    students.find((s) => {
      const real = normalizeTurkishName(s.private_vault.real_name);
      return real.length > 0 && (real === targetDisplay || real === targetUsername);
    }) || null
  );
}

export function canUserAccessDataset(
  user: Pick<PublicStaffUser, 'role' | 'allow_all_files' | 'allowed_file_ids'>,
  datasetId: string,
): boolean {
  if (user.role === 'student') return false;
  if (user.role === 'admin' || user.allow_all_files) return true;
  return user.allowed_file_ids.includes(datasetId);
}

export function buildStudentDatasetMap(
  importedFiles: ImportedFileRecord[],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const f of importedFiles) {
    for (const sid of f.student_ids) {
      let set = map.get(sid);
      if (!set) {
        set = new Set<string>();
        map.set(sid, set);
      }
      set.add(f.id);
    }
  }
  return map;
}

export function filterStudentsByAccess(
  students: StudentRecord[],
  importedFiles: ImportedFileRecord[],
  user: Pick<
    PublicStaffUser,
    'role' | 'allow_all_files' | 'allowed_file_ids' | 'linked_student_id' | 'display_name' | 'username'
  >,
): StudentRecord[] {
  if (user.role === 'student') {
    const selfStudent = findMatchedStudentForUser(students, user);
    return selfStudent ? [selfStudent] : [];
  }
  if (user.role === 'admin' || user.allow_all_files) return students;
  const studentFileMap = buildStudentDatasetMap(importedFiles);
  return students.filter((s) => {
    const fileIds = studentFileMap.get(s.id);
    if (!fileIds || fileIds.size === 0) {
      return canUserAccessDataset(user, DEMO_DATASET_ID);
    }
    for (const fid of fileIds) {
      if (canUserAccessDataset(user, fid)) return true;
    }
    return false;
  });
}

export function filterTeamsByAccess(
  teams: TeamRecord[],
  students: StudentRecord[],
  importedFiles: ImportedFileRecord[],
  user: Pick<
    PublicStaffUser,
    'role' | 'allow_all_files' | 'allowed_file_ids' | 'linked_student_id' | 'display_name' | 'username'
  >,
): TeamRecord[] {
  if (user.role === 'student') {
    const selfStudent = findMatchedStudentForUser(students, user);
    if (!selfStudent) return [];
    return teams.filter((t) => t.member_ids.includes(selfStudent.id));
  }
  if (user.role === 'admin' || user.allow_all_files) return teams;
  const allowedIds = new Set(
    filterStudentsByAccess(students, importedFiles, user).map((s) => s.id),
  );
  return teams.filter((t) => t.member_ids.some((id) => allowedIds.has(id)));
}

export function sortTeamsDescending<T extends { shared_vision_score: number; team_name?: string }>(
  teams: T[],
): T[] {
  return [...teams].sort((a, b) => {
    const diff = (b.shared_vision_score || 0) - (a.shared_vision_score || 0);
    if (diff !== 0) return diff;
    return (a.team_name || '').localeCompare(b.team_name || '', 'tr-TR');
  });
}
