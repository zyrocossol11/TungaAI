export type RoleType = 'Yazılım' | 'Donanım' | 'Tasarım' | 'Araştırma' | 'Sunum';
export type GradeBand = 'Ortaokul' | 'Lise';
export type TrackType = 'Teknofest' | 'BİLSEM' | 'TÜBİTAK';

export const ALL_ROLES: RoleType[] = ['Yazılım', 'Donanım', 'Tasarım', 'Araştırma', 'Sunum'];
export const ALL_GRADE_BANDS: GradeBand[] = ['Ortaokul', 'Lise'];
export const ALL_TRACKS: TrackType[] = ['Teknofest', 'BİLSEM', 'TÜBİTAK'];

export interface PrivateVault {
  real_name: string;
  email: string;
  phone: string;
  institution_name: string;
  kvkk_consent_at: string;
}

export interface FilterPayload {
  anon_id: string;
  role_preferences: RoleType[];
  skills: string[];
  grade_band: GradeBand;
  track: TrackType;
  institution_code: string;
  weekly_hours: number;
}

export interface VectorTextFields {
  project_idea: string;
  problem_interest: string;
  team_expectation: string;
  portfolio_summary: string;
}

export interface StudentRecord {
  id: string;
  is_demo?: boolean;
  created_at: string;
  updated_at: string;
  private_vault: PrivateVault;
  filter_payload: FilterPayload;
  vector_text_fields: VectorTextFields;
  raw_vector_text_fields?: VectorTextFields;
  pii_warnings: string[];
  vector_ready: boolean;
  portfolio_file_name?: string;
}

export interface RegulationChunk {
  id: string;
  regulation_id: string;
  index: number;
  text: string;
}

export interface RegulationDoc {
  id: string;
  title: string;
  track: TrackType | 'Genel';
  source_file_name?: string;
  is_template?: boolean;
  created_at: string;
  char_count: number;
  chunks: RegulationChunk[];
}

export interface HardFilterRules {
  min_team_size: number;
  max_team_size: number;
  same_grade_band: boolean;
  same_institution: boolean;
  require_complementary_roles: boolean;
  match_track: boolean;
  advisor_required: boolean;
  batch_size: number;
}

export type TeamStatus = 'proposed' | 'approved' | 'hold';

export interface TeamMember {
  student_id: string;
  anon_id: string;
  assigned_role: string;
  display_name?: string;
  masked_name?: string;
  real_name?: string;
  email?: string;
  phone?: string;
  institution_name?: string;
  institution_code: string;
  grade_band: GradeBand;
  skills: string[];
  weekly_hours: number;
}

export interface TeamRecord {
  id: string;
  job_id: string;
  team_name: string;
  track: TrackType;
  grade_band: GradeBand;
  shared_vision_score: number;
  roles: Record<string, string>;
  member_ids: string[]; // internal student IDs
  member_anon_map: Record<string, string>; // student_id -> batch anon_id
  rationale: string;
  status: TeamStatus;
  created_at: string;
  updated_at: string;
  rag_titles: string[];
}

export interface TeamViewRecord {
  id: string;
  job_id: string;
  team_name: string;
  track: TrackType;
  grade_band: GradeBand;
  shared_vision_score: number;
  status: TeamStatus;
  rationale: string;
  rag_titles: string[];
  created_at: string;
  updated_at: string;
  members: TeamMember[];
}

export type JobStage =
  | 'Sırada'
  | 'Vektör Havuzları'
  | 'Strata (1 Thread) Eşleştirme'
  | 'Gemini Önizleme Eşleştirme'
  | 'AR Çözümleme'
  | 'Tamamlandı'
  | 'Hata';

export interface BatchAuditLog {
  batch_index: number;
  total_batches: number;
  pool_label: string;
  student_count: number;
  anon_ids: string[];
  rag_chunks_used: Array<{ title: string; snippet: string; score: number }>;
  sanitized_request_json: string;
  raw_response_json: string;
  teams_created: number;
  unmatched_count: number;
  provider_used: string;
  model_used: string;
  duration_ms: number;
  attempt_count: number;
}

export interface MatchingJob {
  id: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  stage: JobStage;
  progress_pct: number;
  provider: 'strata' | 'gemini';
  model: string;
  total_students: number;
  total_batches: number;
  completed_batches: number;
  teams_created: number;
  unmatched_student_ids: string[];
  created_at: string;
  started_at?: string;
  completed_at?: string;
  error_message?: string;
  audit_logs: BatchAuditLog[];
  ephemeral_map_size: number;
}

export interface LocalStrataConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  apiKey: string;
  sendUnmasked?: boolean;
  updatedAt: string;
}

export interface PublicSettingsResponse {
  mode: 'strata' | 'gemini' | 'unconfigured';
  strata: {
    enabled: boolean;
    baseUrl: string;
    model: string;
    hasApiKey: boolean;
    maskedApiKey: string;
    sendUnmasked: boolean;
    updatedAt: string | null;
  };
  geminiAvailable: boolean;
  isLoopbackRequest: boolean;
  storagePath: string;
}

export interface HealthResponse {
  ok: boolean;
  mode: 'strata' | 'gemini' | 'unconfigured';
  providerLabel: string;
  model: string | null;
  maskedStrataUrl: string | null;
  storagePath: string;
  queue: {
    activeJobId: string | null;
    queuedCount: number;
    concurrency: 1;
  };
  counts: {
    students: number;
    teams: number;
    regulations: number;
  };
  isLoopbackRequest: boolean;
}

export interface ImportedFileRecord {
  id: string;
  file_name: string;
  imported_at: string;
  student_ids: string[];
  count: number;
}

export interface StoreSchema {
  version: number;
  students: StudentRecord[];
  imported_files: ImportedFileRecord[];
  regulations: RegulationDoc[];
  rules: HardFilterRules;
  teams: TeamRecord[];
  unmatched_student_ids: string[];
  jobs: MatchingJob[];
  institution_codes: Record<string, string>;
}

export type PrivacyViewMode = 'anon' | 'masked' | 'local';
