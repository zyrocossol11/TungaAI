import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_AUTH_SETTINGS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`;

export class CloudBackupAuthError extends Error {
  code: string;
  domain?: string;

  constructor(code: string, message: string, domain?: string) {
    super(message);
    this.name = 'CloudBackupAuthError';
    this.code = code;
    this.domain = domain;
  }
}

export async function signInCloudBackup(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    const currentDomain = typeof window !== 'undefined' ? window.location.hostname : '';

    if (code === 'auth/unauthorized-domain') {
      throw new CloudBackupAuthError(
        code,
        `Bu alan adı (${currentDomain || 'mevcut adres'}) Firebase Google Giriş yetkili listesinde henüz ekli değil. Aşağıdaki adımdan alan adını ekleyip tekrar deneyin.`,
        currentDomain,
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new CloudBackupAuthError(
        code,
        'Tarayıcı Google giriş penceresini engelledi. Açılır pencere (pop-up) iznini açıp tekrar deneyin.',
      );
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new CloudBackupAuthError(
        code,
        'Google giriş penceresi tamamlanmadan kapatıldı.',
      );
    }
    throw error;
  }
}

export async function signOutCloudBackup(): Promise<void> {
  await signOut(auth);
}

export interface AnonymizedBackupPayload {
  workspaceLabel: string;
  candidates: Array<{
    anonId: string;
    gradeBand: 'Ortaokul' | 'Lise';
    track: string;
    institutionCode: string;
    weeklyHours: number;
    rolePreferences: string[];
    skills: string[];
    datasetLabel: string;
  }>;
  teams: Array<{
    teamId: string;
    teamName: string;
    track: string;
    gradeBand: 'Ortaokul' | 'Lise';
    sharedVisionScore: number;
    status: 'proposed' | 'approved' | 'hold';
    rationale: string;
    memberCodes: string[];
    memberRoles: Record<string, string>;
    roadmapSummary?: string;
    competitionName?: string;
  }>;
  presence: Array<{
    staffId: string;
    displayName: string;
    role: 'admin' | 'client' | 'student';
    isOnline: boolean;
  }>;
}

export async function pushAnonymizedBackup(
  payload: AnonymizedBackupPayload,
): Promise<{ uploadedAt: string; candidateCount: number; teamCount: number }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Bulut yedeği için doğrulanmış bir Google hesabıyla giriş yapın.');
  }
  const ownerId = user.uid;
  const metaPath = `backups/${ownerId}`;

  try {
    const metaRef = doc(db, 'backups', ownerId);
    const existingMeta = await getDoc(metaRef);
    const approvedCount = payload.teams.filter((t) => t.status === 'approved').length;

    const metaBase = {
      ownerId,
      workspaceLabel: payload.workspaceLabel.slice(0, 120) || 'Tunga AI Çalışma Alanı',
      studentCount: Math.min(10000, payload.candidates.length),
      teamCount: Math.min(2000, payload.teams.length),
      approvedTeamCount: Math.min(2000, approvedCount),
      payloadVersion: 1,
      updatedAt: serverTimestamp(),
    };

    if (existingMeta.exists()) {
      await setDoc(metaRef, {
        ...metaBase,
        createdAt: existingMeta.data().createdAt,
      });
    } else {
      await setDoc(metaRef, {
        ...metaBase,
        createdAt: serverTimestamp(),
      });
    }

    const batch = writeBatch(db);

    for (const c of payload.candidates.slice(0, 200)) {
      const safeAnonId = c.anonId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'CAND_X';
      const ref = doc(db, 'backups', ownerId, 'candidates', safeAnonId);
      batch.set(ref, {
        ownerId,
        anonId: safeAnonId,
        gradeBand: c.gradeBand === 'Ortaokul' ? 'Ortaokul' : 'Lise',
        track: c.track.slice(0, 64) || 'Teknofest',
        institutionCode: c.institutionCode.slice(0, 64) || 'Kurum_A',
        weeklyHours: Math.max(1, Math.min(60, Number(c.weeklyHours) || 6)),
        rolePreferences: c.rolePreferences.slice(0, 8),
        skills: c.skills.slice(0, 24),
        datasetLabel: (c.datasetLabel || '').slice(0, 160),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const t of payload.teams.slice(0, 100)) {
      const safeTeamId = t.teamId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'team_x';
      const ref = doc(db, 'backups', ownerId, 'teams', safeTeamId);
      const boundedRoles: Record<string, string> = {};
      Object.entries(t.memberRoles)
        .slice(0, 12)
        .forEach(([k, v]) => {
          boundedRoles[k.slice(0, 64)] = String(v).slice(0, 80);
        });
      const teamDoc: Record<string, unknown> = {
        ownerId,
        teamId: safeTeamId,
        teamName: t.teamName.slice(0, 160) || 'Takım',
        track: t.track.slice(0, 64) || 'Teknofest',
        gradeBand: t.gradeBand === 'Ortaokul' ? 'Ortaokul' : 'Lise',
        sharedVisionScore: Math.max(0, Math.min(100, Number(t.sharedVisionScore) || 0)),
        status: t.status === 'approved' || t.status === 'hold' ? t.status : 'proposed',
        rationale: (t.rationale || '').slice(0, 4000),
        memberCodes: t.memberCodes.slice(0, 12),
        memberRoles: boundedRoles,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (t.roadmapSummary) {
        teamDoc.roadmapSummary = t.roadmapSummary.slice(0, 4000);
      }
      if (t.competitionName) {
        teamDoc.competitionName = t.competitionName.slice(0, 200);
      }
      batch.set(ref, teamDoc);
    }

    for (const p of payload.presence.slice(0, 50)) {
      const safeStaffId = p.staffId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128) || 'staff_x';
      const ref = doc(db, 'backups', ownerId, 'presence', safeStaffId);
      batch.set(ref, {
        ownerId,
        staffId: safeStaffId,
        displayName: p.displayName.slice(0, 100) || 'Personel',
        role: p.role === 'admin' || p.role === 'student' ? p.role : 'client',
        isOnline: Boolean(p.isOnline),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return {
      uploadedAt: new Date().toISOString(),
      candidateCount: payload.candidates.length,
      teamCount: payload.teams.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, metaPath);
  }
}

export interface RemoteBackupSummary {
  exists: boolean;
  workspaceLabel?: string;
  studentCount: number;
  teamCount: number;
  approvedTeamCount: number;
  teams: Array<{
    teamId: string;
    teamName: string;
    track: string;
    gradeBand: 'Ortaokul' | 'Lise';
    sharedVisionScore: number;
    status: 'proposed' | 'approved' | 'hold';
    rationale: string;
    memberCodes: string[];
    memberRoles: Record<string, string>;
    roadmapSummary?: string;
    competitionName?: string;
  }>;
  candidates: Array<{
    anonId: string;
    gradeBand: 'Ortaokul' | 'Lise';
    track: string;
    institutionCode: string;
    weeklyHours: number;
    rolePreferences: string[];
    skills: string[];
    datasetLabel: string;
  }>;
}

export async function fetchAnonymizedBackup(): Promise<RemoteBackupSummary> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Bulut yedeğini görmek için Google hesabıyla giriş yapın.');
  }
  const ownerId = user.uid;

  try {
    const metaSnap = await getDoc(doc(db, 'backups', ownerId));
    if (!metaSnap.exists()) {
      return {
        exists: false,
        studentCount: 0,
        teamCount: 0,
        approvedTeamCount: 0,
        teams: [],
        candidates: [],
      };
    }

    const meta = metaSnap.data();
    const teamsSnap = await getDocs(
      query(
        collection(db, 'backups', ownerId, 'teams'),
        where('ownerId', '==', ownerId),
        limit(100),
      ),
    );
    const candidatesSnap = await getDocs(
      query(
        collection(db, 'backups', ownerId, 'candidates'),
        where('ownerId', '==', ownerId),
        limit(200),
      ),
    );

    return {
      exists: true,
      workspaceLabel: String(meta.workspaceLabel || 'Tunga AI'),
      studentCount: Number(meta.studentCount || 0),
      teamCount: Number(meta.teamCount || 0),
      approvedTeamCount: Number(meta.approvedTeamCount || 0),
      teams: teamsSnap.docs.map((d) => {
        const x = d.data();
        return {
          teamId: String(x.teamId || d.id),
          teamName: String(x.teamName || ''),
          track: String(x.track || 'Teknofest'),
          gradeBand: x.gradeBand === 'Ortaokul' ? 'Ortaokul' : 'Lise',
          sharedVisionScore: Number(x.sharedVisionScore || 0),
          status: x.status === 'approved' || x.status === 'hold' ? x.status : 'proposed',
          rationale: String(x.rationale || ''),
          memberCodes: Array.isArray(x.memberCodes) ? x.memberCodes.map(String) : [],
          memberRoles: (x.memberRoles as Record<string, string>) || {},
          roadmapSummary: x.roadmapSummary ? String(x.roadmapSummary) : undefined,
          competitionName: x.competitionName ? String(x.competitionName) : undefined,
        };
      }),
      candidates: candidatesSnap.docs.map((d) => {
        const x = d.data();
        return {
          anonId: String(x.anonId || d.id),
          gradeBand: x.gradeBand === 'Ortaokul' ? 'Ortaokul' : 'Lise',
          track: String(x.track || 'Teknofest'),
          institutionCode: String(x.institutionCode || 'Kurum_A'),
          weeklyHours: Number(x.weeklyHours || 6),
          rolePreferences: Array.isArray(x.rolePreferences) ? x.rolePreferences.map(String) : [],
          skills: Array.isArray(x.skills) ? x.skills.map(String) : [],
          datasetLabel: String(x.datasetLabel || ''),
        };
      }),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `backups/${ownerId}`);
  }
}

// ------------------------------------------------------------------
// Client-Side AES-256-GCM Encrypted Cross-Computer Workspace Vault
// ------------------------------------------------------------------

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveVaultAesKey(passphrase: string, saltBytes: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const saltCopy = new Uint8Array(saltBytes.byteLength);
  saltCopy.set(saltBytes);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltCopy.buffer,
      iterations: 150000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptWorkspacePayload(
  payload: unknown,
  passphrase: string,
): Promise<{ cipherText: string; iv: string; salt: string }> {
  if (!passphrase || passphrase.length < 4) {
    throw new Error('Şifreli bulut kasası için en az 4 karakterli bir anahtar belirleyin.');
  }
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const ivBytes = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveVaultAesKey(passphrase, saltBytes);
  const plainBytes = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes },
    key,
    plainBytes,
  );
  return {
    cipherText: bytesToBase64(new Uint8Array(encryptedBuf)),
    iv: bytesToBase64(ivBytes),
    salt: bytesToBase64(saltBytes),
  };
}

export async function decryptWorkspacePayload<T = unknown>(
  encrypted: { cipherText: string; iv: string; salt: string },
  passphrase: string,
): Promise<T> {
  if (!passphrase) {
    throw new Error('Bulut kasasını açmak için şifreleme anahtarını girin.');
  }
  const saltBytes = base64ToBytes(encrypted.salt);
  const ivBytes = base64ToBytes(encrypted.iv);
  const cipherBytes = base64ToBytes(encrypted.cipherText);
  const key = await deriveVaultAesKey(passphrase, saltBytes);
  const ivCopy = new Uint8Array(ivBytes.byteLength);
  ivCopy.set(ivBytes);
  const cipherCopy = new Uint8Array(cipherBytes.byteLength);
  cipherCopy.set(cipherBytes);
  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivCopy.buffer },
      key,
      cipherCopy.buffer,
    );
    const jsonText = new TextDecoder().decode(plainBuf);
    return JSON.parse(jsonText) as T;
  } catch {
    throw new Error('Kasa şifresi hatalı veya veri çözümlenemedi.');
  }
}

export async function pushEncryptedWorkspaceVault(params: {
  fullStorePayload: unknown;
  passphrase: string;
  summaryHint: string;
}): Promise<{ uploadedAt: string }> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Şifreli bulut kasası için doğrulanmış Google hesabıyla giriş yapın.');
  }
  const ownerId = user.uid;
  const vaultId = 'primary';
  const vaultPath = `backups/${ownerId}/vault/${vaultId}`;

  const encrypted = await encryptWorkspacePayload(params.fullStorePayload, params.passphrase);
  if (encrypted.cipherText.length > 890000) {
    throw new Error('Çalışma alanı boyutu bulut kasası sınırını aşıyor. Gereksiz eski kayıtları temizleyin.');
  }

  try {
    const metaRef = doc(db, 'backups', ownerId);
    const metaSnap = await getDoc(metaRef);
    if (!metaSnap.exists()) {
      await setDoc(metaRef, {
        ownerId,
        workspaceLabel: 'Tunga AI Çalışma Alanı',
        studentCount: 0,
        teamCount: 0,
        approvedTeamCount: 0,
        payloadVersion: 2,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const vaultRef = doc(db, 'backups', ownerId, 'vault', vaultId);
    const existingVault = await getDoc(vaultRef);
    const baseData = {
      ownerId,
      vaultId,
      cipherText: encrypted.cipherText,
      iv: encrypted.iv,
      salt: encrypted.salt,
      payloadVersion: 2,
      workspaceLabel: 'Tunga AI Tam Çalışma Alanı',
      summaryHint: params.summaryHint.slice(0, 190),
      updatedAt: serverTimestamp(),
    };

    if (existingVault.exists()) {
      await setDoc(vaultRef, {
        ...baseData,
        createdAt: existingVault.data().createdAt,
      });
    } else {
      await setDoc(vaultRef, {
        ...baseData,
        createdAt: serverTimestamp(),
      });
    }

    return { uploadedAt: new Date().toISOString() };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, vaultPath);
  }
}

export async function fetchEncryptedWorkspaceVault(passphrase: string): Promise<{
  exists: boolean;
  summaryHint?: string;
  decryptedStore?: unknown;
}> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Bulut kasasını indirmek için Google hesabıyla giriş yapın.');
  }
  const ownerId = user.uid;
  const vaultRef = doc(db, 'backups', ownerId, 'vault', 'primary');

  try {
    const snap = await getDoc(vaultRef);
    if (!snap.exists()) {
      return { exists: false };
    }
    const data = snap.data();
    const decryptedStore = await decryptWorkspacePayload(
      {
        cipherText: String(data.cipherText || ''),
        iv: String(data.iv || ''),
        salt: String(data.salt || ''),
      },
      passphrase,
    );
    return {
      exists: true,
      summaryHint: data.summaryHint ? String(data.summaryHint) : undefined,
      decryptedStore,
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Kasa şifresi')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, `backups/${ownerId}/vault/primary`);
  }
}
