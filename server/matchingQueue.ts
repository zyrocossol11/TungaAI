import crypto from 'node:crypto';
import type {
  BatchAuditLog,
  MatchingJob,
  StudentRecord,
  TeamRecord,
} from '../src/types';
import { callLLMForMatching, getActiveProvider } from './llmAdapter';
import {
  buildMatchingBatches,
  validateMatchingOutput,
} from './matchingLogic';
import { generateAnonId, scrubVectorFields } from './privacy';
import { getStore, saveStore } from './store';
import {
  buildStudentVectorText,
  computeBatchSimilaritySummary,
  retrieveRelevantChunks,
} from './vectorEngine';

const queue: string[] = [];
let activeJobId: string | null = null;
let processing = false;

export function getQueueStatus() {
  return {
    activeJobId,
    queuedCount: queue.length,
    concurrency: 1 as const,
  };
}

export function buildBatchCandidatePayload(
  students: StudentRecord[],
  batchAnonMap: Map<string, string>,
  sendUnmasked: boolean,
) {
  return students.map((s) => {
    const anonId = batchAnonMap.get(s.id) || s.filter_payload.anon_id;
    if (sendUnmasked) {
      const raw = s.raw_vector_text_fields || s.vector_text_fields;
      return {
        anon_id: anonId,
        real_name: s.private_vault.real_name,
        institution_name: s.private_vault.institution_name,
        ...(s.private_vault.email ? { email: s.private_vault.email } : {}),
        ...(s.private_vault.phone ? { phone: s.private_vault.phone } : {}),
        role_preferences: s.filter_payload.role_preferences,
        skills: s.filter_payload.skills,
        grade_band: s.filter_payload.grade_band,
        track: s.filter_payload.track,
        institution_code: s.filter_payload.institution_code,
        weekly_hours: s.filter_payload.weekly_hours,
        project_idea: raw.project_idea,
        problem_interest: raw.problem_interest,
        team_expectation: raw.team_expectation,
        portfolio_summary: raw.portfolio_summary,
      };
    }

    // Default strict anonymization (ALWAYS enforced for Gemini cloud preview)
    const { scrubbed } = scrubVectorFields(s.vector_text_fields, {
      realName: s.private_vault.real_name,
      institutionName: s.private_vault.institution_name,
    });
    return {
      anon_id: anonId,
      role_preferences: s.filter_payload.role_preferences,
      skills: s.filter_payload.skills,
      grade_band: s.filter_payload.grade_band,
      track: s.filter_payload.track,
      institution_code: s.filter_payload.institution_code,
      weekly_hours: s.filter_payload.weekly_hours,
      project_idea: scrubbed.project_idea,
      problem_interest: scrubbed.problem_interest,
      team_expectation: scrubbed.team_expectation,
      portfolio_summary: scrubbed.portfolio_summary,
    };
  });
}

export function buildSanitizedBatchPayload(
  students: StudentRecord[],
  batchAnonMap: Map<string, string>,
) {
  return buildBatchCandidatePayload(students, batchAnonMap, false);
}

function buildPrompts(params: {
  poolLabel: string;
  candidates: ReturnType<typeof buildBatchCandidatePayload>;
  similarityHints: Array<{ pair: [string, string]; similarity: number }>;
  ragChunks: Array<{ title: string; text: string; score: number }>;
  rules: ReturnType<typeof getStore>['rules'];
  unmasked: boolean;
  retryErrors?: string[];
}) {
  const privacyLine = params.unmasked
    ? 'Yerel sunucu modundasın; öğrenci ad soyad ve kurum bilgileri açık verilmiştir. Ancak JSON içindeki member_ids ve roles anahtarlarında her öğrencinin benzersiz CAND_xxxx anon_id kodunu kullan.'
    : 'Sana yalnızca anonim CAND_xxxx aday kodları verilir. Gerçek isim isteme veya uydurma.';

  const systemPrompt = `Sen bir BİLSEM, Teknofest ve TÜBİTAK öğrenci proje takımı eşleştirme uzmanısın.
Yalnızca geçerli tek bir JSON nesnesi döndür; açıklama veya markdown metni ekleme.
${privacyLine}
Her aday en fazla BİR takıma atanabilir. Takım üye sayıları [${params.rules.min_team_size}, ${params.rules.max_team_size}] aralığında olmalıdır.
Döndürülecek JSON şeması:
{
  "teams": [
    {
      "team_name": "Kısa Türkçe yaratıcı proje teması",
      "member_ids": ["CAND_XXXX", "CAND_YYYY"],
      "shared_vision_score": 88,
      "roles": { "CAND_XXXX": "Yazılım", "CAND_YYYY": "Donanım" },
      "rationale": "Tamamlayıcı roller ve ortak problem odağı hakkında 1-2 cümlelik Türkçe gerekçe."
    }
  ],
  "unmatched_ids": ["CAND_ZZZZ"]
}`;

  const requestObj = {
    pool: params.poolLabel,
    rules: {
      min_team_size: params.rules.min_team_size,
      max_team_size: params.rules.max_team_size,
      same_grade_band: params.rules.same_grade_band,
      same_institution: params.rules.same_institution,
      require_complementary_roles: params.rules.require_complementary_roles,
      match_track: params.rules.match_track,
      advisor_required: params.rules.advisor_required,
    },
    regulations_context: params.ragChunks.map((c) => ({
      title: c.title,
      excerpt: c.text.slice(0, 500),
      relevance: c.score,
    })),
    local_tfidf_similarity_hints: params.similarityHints.slice(0, 12),
    candidates: params.candidates,
    ...(params.retryErrors && params.retryErrors.length > 0
      ? { validation_feedback_to_fix: params.retryErrors }
      : {}),
  };

  return {
    systemPrompt,
    userPrompt: JSON.stringify(requestObj, null, 2),
    sanitizedRequestJson: JSON.stringify(requestObj, null, 2),
  };
}

export function previewMatchingBatches() {
  const store = getStore();
  const provider = getActiveProvider();
  const sendUnmasked = provider.mode === 'strata' && Boolean(provider.sendUnmasked);
  const batches = buildMatchingBatches(store.students, store.rules);
  const usedAnon = new Set<string>();
  return batches.map((b, idx) => {
    const anonMap = new Map<string, string>();
    for (const s of b.students) {
      anonMap.set(s.id, generateAnonId(usedAnon));
    }
    const candidates = buildBatchCandidatePayload(b.students, anonMap, sendUnmasked);
    const queryText = b.students.map((s) => buildStudentVectorText(s)).join(' ');
    const rag = retrieveRelevantChunks(queryText, store.regulations, b.track, 4);
    const hints = computeBatchSimilaritySummary(b.students, anonMap);
    const { sanitizedRequestJson } = buildPrompts({
      poolLabel: b.label,
      candidates,
      similarityHints: hints,
      ragChunks: rag,
      rules: store.rules,
      unmasked: sendUnmasked,
    });
    return {
      batch_index: idx + 1,
      pool_label: b.label,
      student_count: b.students.length,
      grade_band: b.grade_band || 'Karışık',
      track: b.track || 'Karışık',
      anon_ids: Array.from(anonMap.values()),
      rag_titles: rag.map((r) => r.title),
      sanitized_preview_json: sanitizedRequestJson,
    };
  });
}

export function enqueueMatchingJob(): MatchingJob {
  const store = getStore();
  const providerInfo = getActiveProvider();
  if (providerInfo.mode === 'unconfigured') {
    throw new Error(
      'Aktif yapay zeka bağlantısı yok. Bağlantı Ayarları’ndan Strata sunucusunu bağlayın veya AI Studio GEMINI_API_KEY ayarlayın.',
    );
  }
  if (store.students.length < store.rules.min_team_size) {
    throw new Error(
      `Eşleştirme için en az ${store.rules.min_team_size} öğrenci gereklidir.`,
    );
  }

  const batches = buildMatchingBatches(store.students, store.rules);
  const jobId = `job_${crypto.randomBytes(4).toString('hex')}`;
  const job: MatchingJob = {
    id: jobId,
    status: 'queued',
    stage: 'Sırada',
    progress_pct: 5,
    provider: providerInfo.mode === 'strata' ? 'strata' : 'gemini',
    model: providerInfo.model || 'bilinmiyor',
    total_students: store.students.length,
    total_batches: batches.length,
    completed_batches: 0,
    teams_created: 0,
    unmatched_student_ids: [],
    created_at: new Date().toISOString(),
    audit_logs: [],
    ephemeral_map_size: 0,
  };

  store.jobs.unshift(job);
  if (store.jobs.length > 20) store.jobs = store.jobs.slice(0, 20);
  saveStore(store);

  queue.push(jobId);
  void processQueue();
  return job;
}

async function processQueue(): Promise<void> {
  if (processing) return;
  processing = true;

  while (queue.length > 0) {
    const jobId = queue.shift()!;
    activeJobId = jobId;
    await runSingleJob(jobId);
    activeJobId = null;
  }

  processing = false;
}

async function runSingleJob(jobId: string): Promise<void> {
  const store = getStore();
  const job = store.jobs.find((j) => j.id === jobId);
  if (!job) return;

  try {
    job.status = 'running';
    job.started_at = new Date().toISOString();
    job.stage = 'Vektör Havuzları';
    job.progress_pct = 12;
    saveStore(store);

    const batches = buildMatchingBatches(store.students, store.rules);
    job.total_batches = batches.length;

    const newTeams: TeamRecord[] = [];
    const matchedStudentIds = new Set<string>();
    const auditLogs: BatchAuditLog[] = [];
    const usedGlobalAnon = new Set<string>();
    let totalEphemeral = 0;

    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      const batchStart = Date.now();

      // Generate fresh random non-sequential CAND_xxxx tokens for THIS batch
      const idToAnon = new Map<string, string>();
      const anonToId = new Map<string, string>();
      for (const s of batch.students) {
        const anon = generateAnonId(usedGlobalAnon);
        idToAnon.set(s.id, anon);
        anonToId.set(anon, s.id);
      }
      totalEphemeral += idToAnon.size;

      const providerNow = getActiveProvider();
      const sendUnmasked =
        job.provider === 'strata' &&
        providerNow.mode === 'strata' &&
        Boolean(providerNow.sendUnmasked);
      const allowedAnonIds = Array.from(anonToId.keys());
      const candidates = buildBatchCandidatePayload(batch.students, idToAnon, sendUnmasked);
      const queryText = batch.students.map((s) => buildStudentVectorText(s)).join(' ');
      const ragChunks = retrieveRelevantChunks(queryText, store.regulations, batch.track, 4);
      const simHints = computeBatchSimilaritySummary(batch.students, idToAnon);

      job.stage =
        job.provider === 'strata'
          ? 'Strata (1 Thread) Eşleştirme'
          : 'Gemini Önizleme Eşleştirme';
      job.progress_pct = Math.round(15 + (i / Math.max(batches.length, 1)) * 65);
      saveStore(store);

      // Retry once on invalid JSON or validation error
      let lastRaw = '';
      let lastSanitizedReq = '';
      let lastErrors: string[] = [];
      let usedModel = job.model;
      let usedProvider: 'strata' | 'gemini' = job.provider;
      let attempts = 0;
      let acceptedTeams: ReturnType<typeof validateMatchingOutput>['teams'] = [];
      let acceptedUnmatched: string[] = [...allowedAnonIds];

      for (let attempt = 1; attempt <= 2; attempt++) {
        attempts = attempt;
        const { systemPrompt, userPrompt, sanitizedRequestJson } = buildPrompts({
          poolLabel: batch.label,
          candidates,
          similarityHints: simHints,
          ragChunks,
          rules: store.rules,
          unmasked: sendUnmasked,
          retryErrors: attempt === 2 ? lastErrors : undefined,
        });
        lastSanitizedReq = sanitizedRequestJson;

        const llmRes = await callLLMForMatching({
          systemPrompt,
          userPrompt,
          rules: store.rules,
        });
        lastRaw = llmRes.rawText;
        usedModel = llmRes.model;
        usedProvider = llmRes.provider;
        job.model = usedModel;

        const validation = validateMatchingOutput(lastRaw, allowedAnonIds, store.rules);
        if (validation.valid) {
          acceptedTeams = validation.teams;
          acceptedUnmatched = validation.unmatched_ids;
          lastErrors = [];
          break;
        }
        lastErrors = validation.errors;
        if (attempt === 2) {
          // Keep any valid teams that passed individual checks after retry
          acceptedTeams = validation.teams;
          acceptedUnmatched = validation.unmatched_ids;
          if (acceptedTeams.length === 0) {
            throw new Error(
              `Model JSON doğrulaması 2 denemede başarısız oldu: ${lastErrors.join(' | ')}`,
            );
          }
        }
      }

      // One-way AR re-identification strictly on this Mac inside ./data/store.json
      job.stage = 'AR Çözümleme';
      job.progress_pct = Math.round(15 + ((i + 0.85) / Math.max(batches.length, 1)) * 75);
      saveStore(store);

      const now = new Date().toISOString();
      const ragTitles = Array.from(new Set(ragChunks.map((c) => c.title)));

      for (const t of acceptedTeams) {
        const realMemberIds: string[] = [];
        const rolesByStudentId: Record<string, string> = {};
        const memberAnonMap: Record<string, string> = {};

        for (const anonId of t.member_ids) {
          const internalId = anonToId.get(anonId);
          if (!internalId) continue;
          realMemberIds.push(internalId);
          rolesByStudentId[internalId] = t.roles[anonId] || 'Araştırma';
          memberAnonMap[internalId] = anonId;
          matchedStudentIds.add(internalId);
        }

        if (realMemberIds.length < store.rules.min_team_size) continue;

        const firstStudent = store.students.find((s) => s.id === realMemberIds[0]);
        newTeams.push({
          id: `team_${crypto.randomBytes(4).toString('hex')}`,
          job_id: jobId,
          team_name: t.team_name,
          track: firstStudent?.filter_payload.track || 'Teknofest',
          grade_band: firstStudent?.filter_payload.grade_band || 'Lise',
          shared_vision_score: t.shared_vision_score,
          roles: rolesByStudentId,
          member_ids: realMemberIds,
          member_anon_map: memberAnonMap,
          rationale: t.rationale,
          status: 'proposed',
          created_at: now,
          updated_at: now,
          rag_titles: ragTitles,
        });
      }

      auditLogs.push({
        batch_index: i + 1,
        total_batches: batches.length,
        pool_label: batch.label,
        student_count: batch.students.length,
        anon_ids: allowedAnonIds,
        rag_chunks_used: ragChunks.map((c) => ({
          title: c.title,
          snippet: c.text.slice(0, 180) + (c.text.length > 180 ? '…' : ''),
          score: c.score,
        })),
        sanitized_request_json: lastSanitizedReq,
        raw_response_json: lastRaw,
        teams_created: acceptedTeams.length,
        unmatched_count: acceptedUnmatched.length,
        provider_used: usedProvider === 'strata' ? 'Strata (Yerel)' : 'Gemini Önizleme',
        model_used: usedModel,
        duration_ms: Date.now() - batchStart,
        attempt_count: attempts,
      });

      job.completed_batches = i + 1;
      job.audit_logs = auditLogs;
      saveStore(store);
    }

    const allUnmatchedIds = store.students
      .map((s) => s.id)
      .filter((id) => !matchedStudentIds.has(id));

    store.teams = newTeams;
    store.unmatched_student_ids = allUnmatchedIds;

    job.teams_created = newTeams.length;
    job.unmatched_student_ids = allUnmatchedIds;
    job.ephemeral_map_size = totalEphemeral;
    job.stage = 'Tamamlandı';
    job.status = 'completed';
    job.progress_pct = 100;
    job.completed_at = new Date().toISOString();
    saveStore(store);
  } catch (err) {
    job.status = 'failed';
    job.stage = 'Hata';
    job.error_message = err instanceof Error ? err.message : 'Bilinmeyen eşleştirme hatası.';
    job.completed_at = new Date().toISOString();
    saveStore(store);
  }
}
