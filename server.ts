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
  type GradeBand,
  type HardFilterRules,
  type PrivacyViewMode,
  type RoleType,
  type StudentRecord,
  type TeamMember,
  type TeamViewRecord,
  type TrackType,
} from './src/types';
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
  generateAnonId,
  maskApiKey,
  maskTurkishName,
  normalizeSkills,
  scrubPII,
  scrubVectorFields,
} from './server/privacy';
import { DEFAULT_RULES } from './server/seedData';
import {
  clearLocalStrataConfig,
  getOrAssignInstitutionCode,
  getStore,
  readLocalStrataConfig,
  saveStore,
  STORE_PATH,
  writeLocalStrataConfig,
} from './server/store';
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
app.use(express.json({ limit: '6mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

function isLoopbackRequest(req: Request): boolean {
  const remote = req.socket.remoteAddress || '';
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded && String(forwarded).trim().length > 0) {
    // Reject requests routed through a public reverse proxy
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

function buildTeamViews(viewMode: PrivacyViewMode): {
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
  const studentMap = new Map(store.students.map((s) => [s.id, s]));

  const teams: TeamViewRecord[] = store.teams.map((t) => {
    const members: TeamMember[] = t.member_ids
      .map((studentId) => {
        const s = studentMap.get(studentId);
        if (!s) return null;
        const anonId = t.member_anon_map[studentId] || s.filter_payload.anon_id;
        const masked = maskTurkishName(s.private_vault.real_name);
        const base: TeamMember = {
          student_id: s.id,
          anon_id: anonId,
          assigned_role: t.roles[studentId] || s.filter_payload.role_preferences[0] || 'Üye',
          masked_name: masked,
          display_name:
            viewMode === 'anon'
              ? anonId
              : viewMode === 'local'
                ? s.private_vault.real_name
                : masked,
          institution_code: s.filter_payload.institution_code,
          grade_band: s.filter_payload.grade_band,
          skills: s.filter_payload.skills,
          weekly_hours: s.filter_payload.weekly_hours,
        };
        if (viewMode === 'local') {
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
      track: t.track,
      grade_band: t.grade_band,
      shared_vision_score: t.shared_vision_score,
      status: t.status,
      rationale: t.rationale,
      rag_titles: t.rag_titles,
      created_at: t.created_at,
      updated_at: t.updated_at,
      members,
    };
  });

  const assignedSet = new Set<string>();
  for (const t of store.teams) {
    for (const id of t.member_ids) assignedSet.add(id);
  }

  const unmatched = store.students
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
// Health & Settings
// ------------------------------------------------------------------

app.get('/api/health', (req, res) => {
  const store = getStore();
  const provider = getActiveProvider();
  res.json({
    ok: true,
    mode: provider.mode,
    providerLabel: provider.providerLabel,
    model: provider.model,
    maskedStrataUrl: provider.maskedStrataUrl,
    storagePath: STORE_PATH,
    queue: getQueueStatus(),
    counts: {
      students: store.students.length,
      teams: store.teams.length,
      regulations: store.regulations.length,
    },
    isLoopbackRequest: isLoopbackRequest(req),
  });
});

app.get('/api/settings', (req, res) => {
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

app.post('/api/settings/test-strata', requireLoopback, async (req, res) => {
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

app.put('/api/settings/strata', requireLoopback, (req, res) => {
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

app.post('/api/settings/clear-strata', requireLoopback, (_req, res) => {
  clearLocalStrataConfig();
  const provider = getActiveProvider();
  res.json({ ok: true, mode: provider.mode, providerLabel: provider.providerLabel });
});

// ------------------------------------------------------------------
// Auto-Update (Loopback-only Git updater)
// ------------------------------------------------------------------

app.get('/api/update/status', requireLoopback, async (req, res) => {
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

app.put('/api/update/preferences', requireLoopback, (req, res) => {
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

app.post('/api/update/connect-repo', requireLoopback, async (req, res) => {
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

app.post('/api/update/apply', requireLoopback, async (_req, res) => {
  try {
    const result = await applyUpdate();
    res.json(result);
    if (result.willRestart) {
      // Allow HTTP response to flush, then exit with restart code 75 for start-mac.command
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
// Students
// ------------------------------------------------------------------

app.get('/api/students', (_req, res) => {
  const store = getStore();
  res.json({
    students: store.students.map(formatStudentForClient),
    demoCount: store.students.filter((s) => s.is_demo).length,
  });
});

app.get('/api/students/imports', (_req, res) => {
  const store = getStore();
  res.json({ importedFiles: store.imported_files });
});

app.delete('/api/students/imports/:importId', (req, res) => {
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

  saveStore(store);
  res.json({
    ok: true,
    removedStudents,
    remainingStudents: store.students.length,
  });
});

app.post('/api/students', (req, res) => {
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

app.put('/api/students/:id', (req, res) => {
  const store = getStore();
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

app.delete('/api/students/:id', (req, res) => {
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

app.post('/api/students/:id/document', upload.single('file'), async (req, res) => {
  try {
    const store = getStore();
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

    // Keep portfolio summary concise (1 student = 1 vector) and scrub PII immediately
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

app.delete('/api/students/:id/document', (req, res) => {
  const store = getStore();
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

app.post('/api/students/import', (req, res) => {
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
      importedFile = {
        id: `imp_${crypto.randomBytes(4).toString('hex')}`,
        file_name: safeFileName,
        imported_at: now,
        student_ids: createdStudentIds,
        count: importedCount,
      };
      store.imported_files.unshift(importedFile);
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

app.get('/api/students/:id/payload-preview', (req, res) => {
  const store = getStore();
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

app.get('/api/regulations', (_req, res) => {
  const store = getStore();
  res.json({ regulations: store.regulations });
});

app.post('/api/regulations', upload.single('file'), async (req, res) => {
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

app.delete('/api/regulations/:id', (req, res) => {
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

app.get('/api/rules', (_req, res) => {
  res.json({ rules: getStore().rules });
});

app.put('/api/rules', (req, res) => {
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

app.get('/api/matching/preview', (_req, res) => {
  res.json({
    batches: previewMatchingBatches(),
    provider: getActiveProvider(),
    queue: getQueueStatus(),
  });
});

app.post('/api/matching/run', (_req, res) => {
  try {
    const job = enqueueMatchingJob();
    res.status(202).json({ job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Eşleştirme başlatılamadı.' });
  }
});

app.get('/api/matching/jobs', (_req, res) => {
  const store = getStore();
  res.json({ jobs: store.jobs, queue: getQueueStatus() });
});

app.get('/api/matching/jobs/:jobId', (req, res) => {
  const store = getStore();
  const job = store.jobs.find((j) => j.id === req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Eşleştirme işi bulunamadı.' });
  res.json({ job, queue: getQueueStatus() });
});

// ------------------------------------------------------------------
// Teams & CSV Export
// ------------------------------------------------------------------

app.get('/api/teams', (req, res) => {
  const viewParam = String(req.query.view || 'masked');
  const viewMode: PrivacyViewMode =
    viewParam === 'anon' || viewParam === 'local' ? viewParam : 'masked';
  res.json({
    view: viewMode,
    ...buildTeamViews(viewMode),
  });
});

app.patch('/api/teams/:teamId', (req, res) => {
  const store = getStore();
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
    // Remove from any other team first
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
  } else {
    return res.status(400).json({ error: 'Desteklenmeyen takım işlemi.' });
  }

  saveStore(store);
  const viewMode: PrivacyViewMode =
    req.body?.view === 'anon' || req.body?.view === 'local' ? req.body.view : 'masked';
  res.json({ ok: true, ...buildTeamViews(viewMode) });
});

app.get('/api/teams/export', (req, res) => {
  const modeParam = String(req.query.mode || 'masked');
  const mode: PrivacyViewMode =
    modeParam === 'anon' || modeParam === 'local' ? modeParam : 'masked';
  const { teams, unmatched } = buildTeamViews(mode);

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
// Clear demo/all students
// ------------------------------------------------------------------

app.post('/api/data/clear-students', (req, res) => {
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

app.post('/api/data/reset-rules', (_req, res) => {
  const store = getStore();
  store.rules = { ...DEFAULT_RULES };
  saveStore(store);
  res.json({ rules: store.rules });
});

// Error handler for multer/file upload errors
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
  // Initialize ./data/store.json with seed data if empty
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
