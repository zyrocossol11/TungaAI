export type RoleType = 'Yazılım' | 'Donanım' | 'Tasarım' | 'Araştırma' | 'Sunum';
export type GradeBand = 'Ortaokul' | 'Lise';
export type TrackType = 'Teknofest' | 'BİLSEM' | 'TÜBİTAK';

export const ALL_ROLES: RoleType[] = ['Yazılım', 'Donanım', 'Tasarım', 'Araştırma', 'Sunum'];
export const ALL_GRADE_BANDS: GradeBand[] = ['Ortaokul', 'Lise'];
export const ALL_TRACKS: TrackType[] = ['Teknofest', 'BİLSEM', 'TÜBİTAK'];

export type StaffRole = 'admin' | 'client' | 'student';
export const DEMO_DATASET_ID = '__demo__';

export interface StaffAccount {
  id: string;
  username: string;
  display_name: string;
  role: StaffRole;
  linked_student_id?: string;
  password_hash: string;
  allowed_file_ids: string[];
  allow_all_files: boolean;
  created_at: string;
  updated_at: string;
  last_seen_at?: string;
}

export interface PublicStaffUser {
  id: string;
  username: string;
  display_name: string;
  role: StaffRole;
  linked_student_id?: string;
  allowed_file_ids: string[];
  allow_all_files: boolean;
  created_at: string;
  updated_at: string;
  last_seen_at?: string;
  is_online: boolean;
}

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

export interface RoadmapPhase {
  order: number;
  title: string;
  duration: string;
  goal: string;
  deliverables: string[];
}

export interface MemberTaskStep {
  order: number;
  action: string;
  research_topic: string;
  deliverable: string;
  duration: string;
}

export interface MemberRoadmapTask {
  student_id: string;
  anon_id: string;
  display_name: string;
  role: string;
  steps: MemberTaskStep[];
}

export interface EvaluationCriterion {
  criterion: string;
  weight: string;
  tip: string;
}

export interface PreEvaluationSection {
  section: string;
  limit_note: string;
  guidance: string;
  starter_text: string;
  checklist: string[];
}

export interface WebSourceRef {
  title: string;
  url: string;
}

export interface TeamRoadmap {
  competition_name: string;
  category: string;
  summary: string;
  generated_at: string;
  provider_used: string;
  web_grounded: boolean;
  web_sources: WebSourceRef[];
  format_overview: {
    document_type: string;
    key_rules: string[];
    disqualification_warnings: string[];
    evaluation_criteria: EvaluationCriterion[];
  };
  phases: RoadmapPhase[];
  member_tasks: MemberRoadmapTask[];
  pre_evaluation_template: PreEvaluationSection[];
}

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
  project_title?: string;
  project_purpose?: string;
  project_topic?: string;
  track: TrackType;
  grade_band: GradeBand;
  shared_vision_score: number;
  roles: Record<string, string>;
  member_ids: string[];
  member_anon_map: Record<string, string>;
  rationale: string;
  status: TeamStatus;
  created_at: string;
  updated_at: string;
  rag_titles: string[];
  roadmap?: TeamRoadmap;
}

export interface TeamViewRecord {
  id: string;
  job_id: string;
  team_name: string;
  project_title?: string;
  project_purpose?: string;
  project_topic?: string;
  track: TrackType;
  grade_band: GradeBand;
  shared_vision_score: number;
  status: TeamStatus;
  rationale: string;
  rag_titles: string[];
  created_at: string;
  updated_at: string;
  members: TeamMember[];
  roadmap?: TeamRoadmap;
}

export type EditProposalType =
  | 'rename_team'
  | 'set_team_status'
  | 'add_member'
  | 'remove_member'
  | 'change_member_role'
  | 'update_rationale'
  | 'update_competition_name'
  | 'update_roadmap_phase'
  | 'update_member_task'
  | 'update_project_details'
  | 'regenerate_roadmap';

export interface EditProposal {
  id: string;
  type: EditProposalType;
  summary: string;
  team_id: string;
  team_name: string;
  field_label: string;
  before_value: string;
  after_value: string;
  rationale: string;
  payload: Record<string, unknown>;
}

export interface GeneratedDocumentRef {
  id: string;
  title: string;
  file_name: string;
  doc_type: string;
  team_id?: string;
  created_at: string;
}

export interface GeneratedDocument {
  id: string;
  user_id: string;
  title: string;
  subtitle?: string;
  file_name: string;
  doc_type: string;
  team_id?: string;
  competition_name?: string;
  sections: Array<{
    heading: string;
    body: string;
    bullets?: string[];
  }>;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  proposal?: EditProposal | null;
  proposal_status?: 'pending' | 'accepted' | 'rejected' | 'revised';
  document_ref?: GeneratedDocumentRef | null;
}

export interface ChatSession {
  id: string;
  user_id: string;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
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
    approvedTeams: number;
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
  staff: StaffAccount[];
  chat_sessions: ChatSession[];
  generated_docs: GeneratedDocument[];
  admin_username?: string;
  admin_credential_hash?: string;
}

export interface AuthStatusResponse {
  needsSetup: boolean;
  adminUsesEnv: boolean;
  authenticated: boolean;
  user: PublicStaffUser | null;
}

export type PrivacyViewMode = 'anon' | 'masked' | 'local';
