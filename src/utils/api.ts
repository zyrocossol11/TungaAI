import type {
  AuthStatusResponse,
  ChatSession,
  EditProposal,
  GeneratedDocumentRef,
  HardFilterRules,
  HealthResponse,
  ImportedFileRecord,
  MatchingJob,
  PrivacyViewMode,
  PublicSettingsResponse,
  PublicStaffUser,
  RegulationDoc,
  StaffRole,
  StudentRecord,
  TeamRoadmap,
  TeamViewRecord,
} from '../types';
import type { AnonymizedBackupPayload } from '../lib/firebase';

export interface StudentWithMask extends StudentRecord {
  masked_name: string;
}

export interface UnmatchedStudentView {
  id: string;
  anon_id: string;
  display_name: string;
  masked_name: string;
  real_name?: string;
  grade_band: 'Ortaokul' | 'Lise';
  track: 'Teknofest' | 'BİLSEM' | 'TÜBİTAK';
  role_preferences: string[];
  skills: string[];
  weekly_hours: number;
  institution_code: string;
  institution_name?: string;
}

export interface BatchPreviewItem {
  batch_index: number;
  pool_label: string;
  student_count: number;
  grade_band: string;
  track: string;
  anon_ids: string[];
  rag_titles: string[];
  sanitized_preview_json: string;
}

export interface DatasetOption {
  id: string;
  label: string;
  count: number;
  imported_at?: string;
}

export interface StudentSummaryOption {
  id: string;
  real_name: string;
  anon_id: string;
  grade_band: 'Ortaokul' | 'Lise';
  track: string;
}

export interface UpdateStatusResponse {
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
  preferences: {
    autoCheckOnLaunch: boolean;
    autoApplyOnLaunch: boolean;
  };
  error?: string;
}

// Keep session token strictly in memory (never in localStorage or sessionStorage)
let inMemoryAuthToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setOnUnauthorized(cb: (() => void) | null) {
  onUnauthorizedCallback = cb;
}

function authHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  return headers;
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: authHeaders(init?.headers),
  });
  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      onUnauthorizedCallback?.();
    }
    throw new Error(data?.error || `İstek başarısız (HTTP ${res.status})`);
  }
  return data as T;
}

export const api = {
  // Auth
  authStatus: () => apiFetch<AuthStatusResponse>('/api/auth/status'),
  setupAdmin: (username: string, password: string) =>
    apiFetch<{ token: string; user: PublicStaffUser }>('/api/auth/setup-admin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),
  login: (username: string, password: string) =>
    apiFetch<{ token: string; user: PublicStaffUser }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }),
  logout: () => apiFetch<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  heartbeat: () =>
    apiFetch<{ ok: boolean; user: PublicStaffUser | null }>('/api/auth/heartbeat', {
      method: 'POST',
    }),

  // Admin Staff & Permissions
  adminGetStaff: () =>
    apiFetch<{
      staff: PublicStaffUser[];
      datasets: DatasetOption[];
      students: StudentSummaryOption[];
    }>('/api/admin/staff'),
  adminCreateStaff: (payload: {
    username: string;
    display_name: string;
    password: string;
    role?: StaffRole;
    linked_student_id?: string;
    allowed_file_ids: string[];
    allow_all_files: boolean;
  }) =>
    apiFetch<{ staffMember: PublicStaffUser }>('/api/admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  adminUpdateStaff: (
    staffId: string,
    payload: {
      display_name?: string;
      password?: string;
      role?: StaffRole;
      linked_student_id?: string;
      allowed_file_ids?: string[];
      allow_all_files?: boolean;
    },
  ) =>
    apiFetch<{ staffMember: PublicStaffUser }>(`/api/admin/staff/${encodeURIComponent(staffId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  adminGrantAllFiles: (staffId: string) =>
    apiFetch<{ ok: boolean; staffMember: PublicStaffUser }>(
      `/api/admin/staff/${encodeURIComponent(staffId)}/grant-all`,
      { method: 'POST' },
    ),
  adminDeleteStaff: (staffId: string) =>
    apiFetch<{ ok: boolean }>(`/api/admin/staff/${encodeURIComponent(staffId)}`, {
      method: 'DELETE',
    }),
  adminGetBackupPayload: () => apiFetch<AnonymizedBackupPayload>('/api/admin/backup-payload'),
  exportEncryptedVault: () =>
    apiFetch<{ vaultPayload: unknown; summaryHint: string }>('/api/sync/export-vault'),
  restoreEncryptedVault: (vaultPayload: unknown) =>
    apiFetch<{
      ok: boolean;
      restoredAdminUsername: string;
      counts: { students: number; teams: number; staff: number };
    }>('/api/sync/restore-vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vaultPayload }),
    }),

  // Core Workspace
  health: () => apiFetch<HealthResponse>('/api/health'),
  getSettings: () => apiFetch<PublicSettingsResponse>('/api/settings'),
  testStrata: (baseUrl: string, apiKey: string, sendUnmasked?: boolean) =>
    apiFetch<{
      ok: boolean;
      baseUrl: string;
      maskedUrl: string;
      models: string[];
      detectedModel: string;
      maskedApiKey: string;
      message: string;
    }>('/api/settings/test-strata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl, apiKey, sendUnmasked }),
    }),
  saveStrata: (baseUrl: string, model: string, apiKey: string, sendUnmasked?: boolean) =>
    apiFetch<{ ok: boolean }>('/api/settings/strata', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseUrl, model, apiKey, sendUnmasked }),
    }),
  clearStrata: () =>
    apiFetch<{ ok: boolean; mode: string; providerLabel: string }>(
      '/api/settings/clear-strata',
      { method: 'POST' },
    ),

  getStudents: () =>
    apiFetch<{ students: StudentWithMask[]; demoCount: number }>('/api/students'),
  createStudent: (payload: Record<string, unknown>) =>
    apiFetch<{ student: StudentWithMask }>('/api/students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateStudent: (id: string, payload: Record<string, unknown>) =>
    apiFetch<{ student: StudentWithMask }>(`/api/students/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteStudent: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/students/${id}`, { method: 'DELETE' }),
  uploadStudentDoc: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return apiFetch<{ student: StudentWithMask; extractedLength: number; warnings: string[] }>(
      `/api/students/${id}/document`,
      { method: 'POST', body: fd },
    );
  },
  deleteStudentDoc: (id: string) =>
    apiFetch<{ student: StudentWithMask }>(`/api/students/${id}/document`, {
      method: 'DELETE',
    }),
  getImports: () =>
    apiFetch<{ importedFiles: ImportedFileRecord[] }>('/api/students/imports'),
  deleteImport: (importId: string) =>
    apiFetch<{ ok: boolean; removedStudents: number; remainingStudents: number }>(
      `/api/students/imports/${encodeURIComponent(importId)}`,
      { method: 'DELETE' },
    ),
  importStudents: (rows: Array<Record<string, unknown>>, fileName?: string) =>
    apiFetch<{
      ok: boolean;
      importedCount: number;
      totalPiiWarnings: number;
      totalStudents: number;
      importedFile: ImportedFileRecord | null;
    }>('/api/students/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rows, file_name: fileName }),
    }),
  getPayloadPreview: (id: string) =>
    apiFetch<{
      id: string;
      masked_name: string;
      private_vault: StudentRecord['private_vault'];
      filter_payload: StudentRecord['filter_payload'];
      vector_text_fields: StudentRecord['vector_text_fields'];
      pii_warnings: string[];
    }>(`/api/students/${id}/payload-preview`),

  getRegulations: () =>
    apiFetch<{ regulations: RegulationDoc[] }>('/api/regulations'),
  addRegulationFile: (file: File, title: string, track: string) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('title', title);
    fd.append('track', track);
    return apiFetch<{ regulation: RegulationDoc }>('/api/regulations', {
      method: 'POST',
      body: fd,
    });
  },
  addRegulationText: (title: string, track: string, text: string) =>
    apiFetch<{ regulation: RegulationDoc }>('/api/regulations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, track, text }),
    }),
  deleteRegulation: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/regulations/${id}`, { method: 'DELETE' }),

  getRules: () => apiFetch<{ rules: HardFilterRules }>('/api/rules'),
  saveRules: (rules: HardFilterRules) =>
    apiFetch<{ rules: HardFilterRules }>('/api/rules', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(rules),
    }),
  resetRules: () =>
    apiFetch<{ rules: HardFilterRules }>('/api/data/reset-rules', { method: 'POST' }),

  getMatchingPreview: () =>
    apiFetch<{
      batches: BatchPreviewItem[];
      provider: {
        mode: string;
        providerLabel: string;
        model: string | null;
        sendUnmasked?: boolean;
      };
      queue: { activeJobId: string | null; queuedCount: number; concurrency: 1 };
    }>('/api/matching/preview'),
  runMatching: () =>
    apiFetch<{ job: MatchingJob }>('/api/matching/run', { method: 'POST' }),
  getJobs: () =>
    apiFetch<{
      jobs: MatchingJob[];
      queue: { activeJobId: string | null; queuedCount: number; concurrency: 1 };
    }>('/api/matching/jobs'),
  getJob: (jobId: string) =>
    apiFetch<{ job: MatchingJob }>(`/api/matching/jobs/${jobId}`),

  getTeams: (view: PrivacyViewMode) =>
    apiFetch<{
      view: PrivacyViewMode;
      teams: TeamViewRecord[];
      unmatched: UnmatchedStudentView[];
    }>(`/api/teams?view=${view}`),
  createManualTeam: (payload: {
    team_name?: string;
    member_ids?: string[];
    roles?: Record<string, string>;
    project_title?: string;
    project_purpose?: string;
    project_topic?: string;
    track?: string;
    grade_band?: string;
    auto_approve?: boolean;
    view?: PrivacyViewMode;
  }) =>
    apiFetch<{
      ok: boolean;
      createdTeamId: string;
      autoPickedCount: number;
      teams: TeamViewRecord[];
      unmatched: UnmatchedStudentView[];
    }>('/api/teams/manual', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  patchTeam: (teamId: string, body: Record<string, unknown>) =>
    apiFetch<{
      ok: boolean;
      teams: TeamViewRecord[];
      unmatched: UnmatchedStudentView[];
    }>(`/api/teams/${teamId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  generateRoadmap: (
    teamId: string,
    payload: {
      competition_name: string;
      category?: string;
      custom_notes?: string;
      view?: PrivacyViewMode;
    },
  ) =>
    apiFetch<{
      ok: boolean;
      roadmap: TeamRoadmap;
      teams: TeamViewRecord[];
      unmatched: UnmatchedStudentView[];
    }>(`/api/teams/${encodeURIComponent(teamId)}/roadmap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  downloadRoadmapPdf: async (teamId: string, view: PrivacyViewMode, teamName?: string) => {
    const res = await fetch(
      `/api/teams/${encodeURIComponent(teamId)}/roadmap/pdf?view=${view}`,
      { headers: authHeaders() },
    );
    if (!res.ok) {
      throw new Error('Yol haritası PDF indirilemedi.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = (teamName || 'yol-haritasi').replace(/[^\w\u00C0-\u024F-]+/g, '-').toLowerCase();
    a.download = `${safeName}-yol-haritasi.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  downloadTeamsCsv: async (mode: PrivacyViewMode) => {
    const res = await fetch(`/api/teams/export?mode=${mode}`, {
      headers: authHeaders(),
    });
    if (!res.ok) {
      throw new Error('CSV indirilemedi.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = mode === 'local' ? 'gercek-isimli' : mode === 'masked' ? 'maskeli' : 'anonim';
    a.download = `tunga-takimlar-${suffix}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  // AI Assistant & Per-Account Chat History + 1-Click PDF
  assistantGetSessions: () =>
    apiFetch<{ sessions: ChatSession[] }>('/api/assistant/sessions'),
  assistantCreateSession: (title?: string) =>
    apiFetch<{ session: ChatSession }>('/api/assistant/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    }),
  assistantDeleteSession: (sessionId: string) =>
    apiFetch<{ ok: boolean }>(`/api/assistant/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }),
  assistantUpdateProposalStatus: (payload: {
    session_id: string;
    message_id: string;
    status: 'pending' | 'accepted' | 'rejected' | 'revised';
    system_note?: string;
  }) =>
    apiFetch<{ ok: boolean; session: ChatSession | null }>('/api/assistant/proposal-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  assistantChat: (payload: {
    session_id?: string;
    message: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    revise_context?: EditProposal | null;
  }) =>
    apiFetch<{
      reply: string;
      proposal: EditProposal | null;
      document_ref: GeneratedDocumentRef | null;
      provider: string;
      session: ChatSession;
      userMessageId: string;
      assistantMessageId: string;
    }>('/api/assistant/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  assistantApply: (
    proposal: EditProposal,
    view: PrivacyViewMode,
    sessionId?: string,
    messageId?: string,
  ) =>
    apiFetch<{
      ok: boolean;
      undoId: string;
      roadmapRegenerated?: boolean;
      teams: TeamViewRecord[];
      unmatched: UnmatchedStudentView[];
    }>('/api/assistant/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ proposal, view, session_id: sessionId, message_id: messageId }),
    }),
  assistantUndo: (undoId: string, view: PrivacyViewMode) =>
    apiFetch<{
      ok: boolean;
      teams: TeamViewRecord[];
      unmatched: UnmatchedStudentView[];
    }>('/api/assistant/undo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ undoId, view }),
    }),
  downloadGeneratedDocPdf: async (docId: string, fileName?: string) => {
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/pdf`, {
      headers: authHeaders(),
    });
    if (!res.ok) {
      throw new Error('PDF belgesi indirilemedi.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName?.endsWith('.pdf') ? fileName : `${fileName || 'tunga-belge'}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  clearStudents: (onlyDemo: boolean) =>
    apiFetch<{ ok: boolean; remainingStudents: number }>('/api/data/clear-students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ onlyDemo }),
    }),

  getUpdateStatus: (fetchRemote = true) =>
    apiFetch<UpdateStatusResponse>(`/api/update/status?fetch=${fetchRemote ? '1' : '0'}`),
  saveUpdatePreferences: (prefs: {
    autoCheckOnLaunch?: boolean;
    autoApplyOnLaunch?: boolean;
  }) =>
    apiFetch<{
      ok: boolean;
      preferences: { autoCheckOnLaunch: boolean; autoApplyOnLaunch: boolean };
    }>('/api/update/preferences', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(prefs),
    }),
  connectUpdateRepo: (repoUrl: string) =>
    apiFetch<{ ok: boolean; status: UpdateStatusResponse }>('/api/update/connect-repo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoUrl }),
    }),
  applyUpdate: () =>
    apiFetch<{
      ok: boolean;
      fromCommit: string;
      toCommit: string;
      depsInstalled: boolean;
      rebuilt: boolean;
      willRestart: boolean;
      message: string;
    }>('/api/update/apply', { method: 'POST' }),
};
