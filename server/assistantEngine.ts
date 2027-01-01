import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  EditProposal,
  EditProposalType,
  GeneratedDocument,
  HardFilterRules,
  PublicStaffUser,
  StoreSchema,
  StudentRecord,
  TeamRecord,
  TeamStatus,
} from '../src/types';
import { maskTurkishName, scrubPII } from './privacy';
import { readLocalStrataConfig } from './store';
import { validateStrataBaseUrl } from './llmAdapter';
import { sanitizePdfFilename } from './pdfGenerator';

const ALLOWED_PROPOSAL_TYPES = new Set<EditProposalType>([
  'rename_team',
  'set_team_status',
  'add_member',
  'remove_member',
  'change_member_role',
  'update_rationale',
  'update_competition_name',
  'update_roadmap_phase',
  'update_member_task',
  'update_project_details',
  'regenerate_roadmap',
]);

export interface ApplyProposalResult {
  ok: boolean;
  error?: string;
  team?: TeamRecord;
  previousTeamSnapshot?: TeamRecord;
  shouldRegenerateRoadmap?: boolean;
  competitionNameOverride?: string;
  customNotesOverride?: string;
}

/**
 * Pure, strictly validated edit executor for AI Assistant proposals.
 * NEVER modifies raw student source data (private_vault / students list).
 */
export function applyEditProposal(
  store: StoreSchema,
  proposal: EditProposal,
  permittedTeamIds: Set<string>,
  permittedStudentIds: Set<string>,
  userRole: PublicStaffUser['role'] = 'admin',
): ApplyProposalResult {
  if (userRole === 'student') {
    return {
      ok: false,
      error: 'Öğrenci hesapları resmi takım yapısını veya yol haritasını doğrudan değiştiremez.',
    };
  }

  if (!proposal || !ALLOWED_PROPOSAL_TYPES.has(proposal.type)) {
    return {
      ok: false,
      error: 'Bu değişiklik türü desteklenmiyor. Ham öğrenci verileri güvenlik gereği salt okunurdur.',
    };
  }

  const team = store.teams.find((t) => t.id === proposal.team_id);
  if (!team) {
    return { ok: false, error: 'Hedef takım bulunamadı.' };
  }
  if (!permittedTeamIds.has(team.id)) {
    return { ok: false, error: 'Bu takım üzerinde düzenleme yetkiniz yok.' };
  }

  const previousTeamSnapshot: TeamRecord = JSON.parse(JSON.stringify(team));
  const payload = proposal.payload || {};
  const now = new Date().toISOString();

  switch (proposal.type) {
    case 'rename_team': {
      const nextName = String(payload.team_name || proposal.after_value || '').trim().slice(0, 120);
      if (!nextName) return { ok: false, error: 'Yeni takım adı boş olamaz.' };
      team.team_name = nextName;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'set_team_status': {
      const status = String(payload.status || '').trim() as TeamStatus;
      if (status !== 'approved' && status !== 'hold' && status !== 'proposed') {
        return { ok: false, error: 'Geçersiz takım durumu.' };
      }
      team.status = status;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'add_member': {
      const studentId = String(payload.student_id || '').trim();
      const role = String(payload.role || 'Araştırma').trim().slice(0, 60) || 'Araştırma';
      const student = store.students.find((s) => s.id === studentId);
      if (!student) return { ok: false, error: 'Eklenecek öğrenci bulunamadı.' };
      if (!permittedStudentIds.has(student.id)) {
        return { ok: false, error: 'Bu öğrenci kaydına erişim yetkiniz yok.' };
      }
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
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'remove_member': {
      const studentId = String(payload.student_id || '').trim();
      if (!team.member_ids.includes(studentId)) {
        return { ok: false, error: 'Öğrenci bu takımda bulunmuyor.' };
      }
      team.member_ids = team.member_ids.filter((id) => id !== studentId);
      delete team.roles[studentId];
      if (!store.unmatched_student_ids.includes(studentId)) {
        store.unmatched_student_ids.push(studentId);
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'change_member_role': {
      const studentId = String(payload.student_id || '').trim();
      const role = String(payload.role || '').trim().slice(0, 60);
      if (!role) return { ok: false, error: 'Yeni rol boş olamaz.' };
      if (!team.member_ids.includes(studentId)) {
        return { ok: false, error: 'Belirtilen öğrenci bu takımda değil.' };
      }
      team.roles[studentId] = role;
      if (team.roadmap) {
        const mt = team.roadmap.member_tasks.find((m) => m.student_id === studentId);
        if (mt) mt.role = role;
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'update_rationale': {
      const text = String(payload.rationale || proposal.after_value || '').trim().slice(0, 2000);
      if (!text) return { ok: false, error: 'Gerekçe metni boş olamaz.' };
      team.rationale = text;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'update_competition_name': {
      const compName = String(payload.competition_name || proposal.after_value || '')
        .trim()
        .slice(0, 140);
      if (!compName) return { ok: false, error: 'Yarışma adı boş olamaz.' };
      if (!team.roadmap) {
        return { ok: false, error: 'Bu takım için henüz oluşturulmuş yol haritası yok.' };
      }
      team.roadmap.competition_name = compName;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'update_roadmap_phase': {
      if (!team.roadmap) {
        return { ok: false, error: 'Bu takım için henüz oluşturulmuş yol haritası yok.' };
      }
      const order = Number(payload.phase_order) || 1;
      const phase = team.roadmap.phases.find((p) => p.order === order) || team.roadmap.phases[0];
      if (!phase) return { ok: false, error: 'İlgili yol haritası aşaması bulunamadı.' };
      if (payload.title) phase.title = String(payload.title).trim().slice(0, 140);
      if (payload.duration) phase.duration = String(payload.duration).trim().slice(0, 80);
      if (payload.goal) phase.goal = String(payload.goal).trim().slice(0, 600);
      if (Array.isArray(payload.deliverables)) {
        phase.deliverables = payload.deliverables.map((d) => String(d).trim()).filter(Boolean).slice(0, 8);
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'update_member_task': {
      if (!team.roadmap) {
        return { ok: false, error: 'Bu takım için henüz oluşturulmuş yol haritası yok.' };
      }
      const studentId = String(payload.student_id || '').trim();
      const memberTask =
        team.roadmap.member_tasks.find((m) => m.student_id === studentId) ||
        team.roadmap.member_tasks.find((m) => m.anon_id === String(payload.anon_id || '').trim());
      if (!memberTask) return { ok: false, error: 'İlgili öğrencinin görev listesi bulunamadı.' };
      const stepOrder = Number(payload.step_order) || 1;
      const existingStep = memberTask.steps.find((s) => s.order === stepOrder);
      const nextStep = {
        order: stepOrder,
        action: String(payload.action || existingStep?.action || '').trim().slice(0, 500),
        research_topic: String(payload.research_topic || existingStep?.research_topic || '')
          .trim()
          .slice(0, 400),
        deliverable: String(payload.deliverable || existingStep?.deliverable || '')
          .trim()
          .slice(0, 300),
        duration: String(payload.duration || existingStep?.duration || '1. Hafta')
          .trim()
          .slice(0, 80),
      };
      if (existingStep) {
        Object.assign(existingStep, nextStep);
      } else {
        memberTask.steps.push(nextStep);
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }

    case 'update_project_details': {
      if (typeof payload.team_name === 'string' && payload.team_name.trim()) {
        team.team_name = payload.team_name.trim().slice(0, 120);
      }
      if (typeof payload.project_title === 'string') {
        team.project_title = payload.project_title.trim().slice(0, 180);
      }
      if (typeof payload.project_purpose === 'string') {
        team.project_purpose = payload.project_purpose.trim().slice(0, 800);
      }
      if (typeof payload.project_topic === 'string') {
        team.project_topic = payload.project_topic.trim().slice(0, 300);
      }
      if (typeof payload.rationale === 'string' && payload.rationale.trim()) {
        team.rationale = payload.rationale.trim().slice(0, 1500);
      }
      team.updated_at = now;
      const regen = Boolean(payload.regenerate_roadmap);
      return {
        ok: true,
        team,
        previousTeamSnapshot,
        shouldRegenerateRoadmap: regen,
        competitionNameOverride:
          typeof payload.competition_name === 'string' && payload.competition_name.trim()
            ? payload.competition_name.trim()
            : team.roadmap?.competition_name || team.track,
        customNotesOverride:
          typeof payload.custom_notes === 'string' ? payload.custom_notes.trim() : undefined,
      };
    }

    case 'regenerate_roadmap': {
      team.updated_at = now;
      return {
        ok: true,
        team,
        previousTeamSnapshot,
        shouldRegenerateRoadmap: true,
        competitionNameOverride:
          typeof payload.competition_name === 'string' && payload.competition_name.trim()
            ? payload.competition_name.trim()
            : team.roadmap?.competition_name || team.track,
        customNotesOverride:
          typeof payload.custom_notes === 'string' ? payload.custom_notes.trim() : undefined,
      };
    }
  }
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function wantsPdfDocument(message: string): boolean {
  const lower = message.toLocaleLowerCase('tr-TR');
  return (
    /\bpdf\b/i.test(lower) ||
    lower.includes('dosya oluştur') ||
    lower.includes('rapor oluştur') ||
    lower.includes('şablona göre yaz') ||
    lower.includes('ön değerlendirme raporu')
  );
}

function buildGeneratedDocFromDraft(params: {
  draft: Record<string, unknown>;
  userId: string;
  permittedTeams: TeamRecord[];
}): GeneratedDocument {
  const rawSections = Array.isArray(params.draft.sections) ? params.draft.sections : [];
  const sections = rawSections
    .filter((s) => s && typeof s === 'object')
    .slice(0, 12)
    .map((s) => {
      const obj = s as Record<string, unknown>;
      return {
        heading: String(obj.heading || 'Bölüm').slice(0, 140),
        body: String(obj.body || '').slice(0, 4000),
        bullets: Array.isArray(obj.bullets)
          ? obj.bullets.map((b) => String(b).slice(0, 400)).filter(Boolean).slice(0, 12)
          : undefined,
      };
    });

  const title = String(params.draft.title || 'Ön Değerlendirme Raporu').slice(0, 160);
  const teamIdRaw = typeof params.draft.team_id === 'string' ? params.draft.team_id.trim() : undefined;
  const validTeam = teamIdRaw ? params.permittedTeams.find((t) => t.id === teamIdRaw) : undefined;

  return {
    id: `doc_${crypto.randomBytes(5).toString('hex')}`,
    user_id: params.userId,
    title,
    subtitle: params.draft.subtitle ? String(params.draft.subtitle).slice(0, 160) : validTeam?.team_name,
    file_name: sanitizePdfFilename(String(params.draft.file_name || title)),
    doc_type: String(params.draft.doc_type || 'Ön Değerlendirme Raporu').slice(0, 80),
    team_id: validTeam?.id,
    competition_name: params.draft.competition_name
      ? String(params.draft.competition_name).slice(0, 120)
      : validTeam?.roadmap?.competition_name || validTeam?.track,
    sections:
      sections.length > 0
        ? sections
        : [
            {
              heading: '1. Proje Özeti',
              body: String(params.draft.body || params.draft.summary || title).slice(0, 4000),
            },
          ],
    created_at: new Date().toISOString(),
  };
}

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: unknown;
    outputs?: Array<{ type?: string; text?: unknown; content?: unknown }>;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (Array.isArray(obj.outputs)) {
    const parts = obj.outputs
      .map((o) => {
        if (typeof o?.text === 'string') return o.text;
        if (typeof o?.content === 'string') return o.content;
        return '';
      })
      .filter((t) => t.trim().length > 0);
    if (parts.length > 0) return parts.join('\n').trim();
  }
  return '';
}

function buildLocalFallbackAssistantResult(params: {
  message: string;
  userId: string;
  permittedTeams: TeamRecord[];
  permittedStudents: StudentRecord[];
  reason?: string;
}): {
  reply: string;
  proposal: EditProposal | null;
  document: GeneratedDocument | null;
  provider: string;
} {
  const firstTeam = params.permittedTeams[0];
  if (wantsPdfDocument(params.message)) {
    const sections = firstTeam?.roadmap?.pre_evaluation_template?.length
      ? firstTeam.roadmap.pre_evaluation_template.map((sec) => ({
          heading: sec.section,
          body: `${sec.guidance}\n\nTaslak Metin:\n${sec.starter_text}`,
          bullets: sec.checklist,
        }))
      : [
          {
            heading: '1. Proje Başlığı ve Özet',
            body: `${firstTeam?.project_title || firstTeam?.team_name || 'Proje Taslağı'} için hazırlanmış formata uygun ön değerlendirme özeti. Konu: ${firstTeam?.project_topic || 'Belirtilecek'}.`,
            bullets: ['Problem tanımı netleştirildi', 'Hedef kitle ve beklenen etki özetlendi'],
          },
          {
            heading: '2. Problem Tanımı ve Amaç',
            body: firstTeam?.project_purpose || firstTeam?.rationale || 'Proje amacı ve çözülen temel problem bu bölümde detaylandırılır.',
          },
          {
            heading: '3. Yöntem ve İş-Zaman Planı',
            body: 'Takım içi rol dağılımı, alt sistem mimarisi, doğrulama metrikleri ve haftalık çalışma takvimi adım adım uygulanacaktır.',
          },
        ];

    const doc = buildGeneratedDocFromDraft({
      draft: {
        title: firstTeam?.project_title || `${firstTeam?.team_name || 'Tunga AI'} Ön Değerlendirme Raporu`,
        subtitle: firstTeam?.team_name || 'Ön Değerlendirme Taslağı',
        doc_type: firstTeam?.roadmap?.format_overview?.document_type || 'Ön Değerlendirme Raporu',
        team_id: firstTeam?.id,
        competition_name: firstTeam?.roadmap?.competition_name || firstTeam?.track || 'Yarışma Başvurusu',
        sections,
      },
      userId: params.userId,
      permittedTeams: params.permittedTeams,
    });

    return {
      reply: `İstediğiniz **${doc.title}** belgesini formata uygun PDF olarak hazırladım. Aşağıdaki **"PDF İndir"** düğmesine tıklayarak dosyayı hemen bilgisayarınıza indirebilirsiniz.`,
      proposal: null,
      document: doc,
      provider: 'Tunga Şablon Motoru',
    };
  }

  return {
    reply: firstTeam
      ? `Şu anda erişiminiz olan **${params.permittedTeams.length} takım** ve **${params.permittedStudents.length} öğrenci** kaydı görünüyor (ör. **${firstTeam.team_name}**, Uyum: %${firstTeam.shared_vision_score}). ${params.reason ? `Not: ${params.reason}. ` : ''}İsterseniz takım adı, rol, konu veya ön değerlendirme PDF raporu hakkında doğrudan net bir komut yazabilirsiniz.`
      : `Sistemde henüz görüntülenecek takım kaydı bulunmuyor. Veri Yükleme veya Takımlar sekmesinden bir takım oluşturup tekrar sorabilirsiniz.`,
    proposal: null,
    document: null,
    provider: 'Yerel Özet',
  };
}

export async function chatWithAssistant(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  reviseContext?: EditProposal | null;
  user: PublicStaffUser;
  permittedStudents: StudentRecord[];
  permittedTeams: TeamRecord[];
  rules: HardFilterRules;
}): Promise<{
  reply: string;
  proposal: EditProposal | null;
  document: GeneratedDocument | null;
  provider: string;
}> {
  const local = readLocalStrataConfig();
  const isLocalStrata = Boolean(local && local.enabled && local.baseUrl && local.apiKey);
  const useUnmaskedLocal = isLocalStrata && Boolean(local?.sendUnmasked);
  const isStudent = params.user.role === 'student';

  const studentSummary = params.permittedStudents.slice(0, 60).map((s) => ({
    student_id: s.id,
    anon_id: s.filter_payload.anon_id,
    display_name: useUnmaskedLocal
      ? s.private_vault.real_name
      : maskTurkishName(s.private_vault.real_name),
    grade_band: s.filter_payload.grade_band,
    track: s.filter_payload.track,
    roles: s.filter_payload.role_preferences,
    skills: s.filter_payload.skills.slice(0, 6),
    weekly_hours: s.filter_payload.weekly_hours,
  }));

  const teamSummary = params.permittedTeams.slice(0, 40).map((t) => ({
    team_id: t.id,
    team_name: t.team_name,
    project_title: t.project_title || '',
    project_purpose: t.project_purpose || '',
    project_topic: t.project_topic || '',
    status: t.status,
    score: t.shared_vision_score,
    track: t.track,
    grade_band: t.grade_band,
    rationale: t.rationale.slice(0, 220),
    members: t.member_ids.map((mid) => {
      const stu = params.permittedStudents.find((s) => s.id === mid);
      return {
        student_id: mid,
        anon_id: t.member_anon_map[mid] || stu?.filter_payload.anon_id || mid,
        display_name: stu
          ? useUnmaskedLocal
            ? stu.private_vault.real_name
            : maskTurkishName(stu.private_vault.real_name)
          : mid,
        role: t.roles[mid] || 'Üye',
      };
    }),
    roadmap: t.roadmap
      ? {
          competition_name: t.roadmap.competition_name,
          document_type: t.roadmap.format_overview.document_type,
          phases: t.roadmap.phases.map((p) => ({
            order: p.order,
            title: p.title,
            duration: p.duration,
            goal: p.goal.slice(0, 120),
          })),
        }
      : null,
  }));

  const roleLabel =
    params.user.role === 'admin'
      ? 'Yönetici'
      : isStudent
        ? 'Öğrenci'
        : 'İdari Personel / Öğretmen';

  const systemPrompt = `Sen "Tunga AI Asistan"sın — öğretmenler, idareciler ve öğrenciler için sıcak, net, pratik Türkçe konuşan bir proje danışmanı ve yardımcı chatbotsun.
Normal sohbet sorularını (pedagoji, proje fikirleri, yarışma önerileri, rapor yazımı, genel sorular) rahatça yanıtla.

KULLANICI: ${params.user.display_name} (${roleLabel})
ERİŞİM İZNİ OLAN ÖĞRENCİLER (${studentSummary.length}):
${JSON.stringify(studentSummary)}

ERİŞİM İZNİ OLAN TAKIMLAR (${teamSummary.length}):
${JSON.stringify(teamSummary)}

AKTİF KURALLAR: min ${params.rules.min_team_size}, max ${params.rules.max_team_size} kişi; aynı kademe=${params.rules.same_grade_band}; tamamlayıcı rol=${params.rules.require_complementary_roles}.

KESİN GÜVENLİK KURALLARI:
- Ham öğrenci verilerini (öğrencinin adı, e-postası, telefonu, okulu, eklediği ham dosya kayıtları) DEĞİŞTİREMEZSİN. Kullanıcı ham öğrenci bilgisini değiştirmeni isterse "proposal": null döndür.
${
  isStudent
    ? '- Kullanıcı ÖĞRENCİ rolünde olduğu için takım kadrosu/onay/proje düzenleme önerisi ("proposal") ÜRETME; "proposal" daima null olsun. Sadece öğrencinin kendi takımı ve projesi hakkında rehberlik ver ve isterse PDF raporu taslağı ("document_draft") üret.'
    : '- Değişiklikleri asla kendiliğinden uygulamış gibi konuşma; kullanıcıya "Aşağıdaki onay kutusundan kabul edebilir, reddedebilir veya revize isteyebilirsiniz." de.'
}

${
  isStudent
    ? ''
    : `DESTEKLENEN "proposal.type" DEĞERLERİ:
- "rename_team": payload { "team_name": "Yeni Ad" }
- "set_team_status": payload { "status": "approved" | "hold" | "proposed" }
- "add_member": payload { "student_id": "...", "role": "Yazılım|Donanım|Tasarım|Araştırma|Sunum" }
- "remove_member": payload { "student_id": "..." }
- "change_member_role": payload { "student_id": "...", "role": "..." }
- "update_rationale": payload { "rationale": "..." }
- "update_competition_name": payload { "competition_name": "..." }
- "update_roadmap_phase": payload { "phase_order": 1, "title": "...", "duration": "...", "goal": "..." }
- "update_member_task": payload { "student_id": "...", "step_order": 1, "action": "...", "research_topic": "...", "deliverable": "...", "duration": "..." }
- "update_project_details": Projenin başlığını, amacını, konusunu günceller ve istenirse yol haritasını yeniden oluşturur!
  payload: { "team_name"?: "...", "project_title"?: "...", "project_purpose"?: "...", "project_topic"?: "...", "regenerate_roadmap": true/false, "competition_name"?: "..." }
- "regenerate_roadmap": Onaylanan takımın yol haritasını yeni konu/yarışmaya göre yeniden oluşturur.
  payload: { "competition_name"?: "...", "custom_notes"?: "..." }`
}

PDF DOSYASI OLUŞTURMA ("document_draft"):
Kullanıcı ön değerlendirme raporu, proje özeti, yol haritası veya herhangi bir belgeyi **PDF olarak** oluşturmanı isterse JSON içinde "document_draft" alanını doldur:
"document_draft": null veya {
  "title": "Rapor Başlığı",
  "subtitle": "Takım veya Alt Başlık",
  "file_name": "on-degerlendirme-raporu.pdf",
  "doc_type": "Teknofest ÖTR / TÜBİTAK 2204-A / Proje Raporu",
  "team_id": "varsa ilgili takım id",
  "competition_name": "ilgili yarışma adı",
  "sections": [
    { "heading": "1. Proje Özeti", "body": "Detaylı ve formata uygun Türkçe metin...", "bullets": ["isteğe bağlı madde 1", "madde 2"] }
  ]
}

${
  params.reviseContext
    ? `KULLANICI BU ÖNERİYİ REVİZE ETMENİ İSTİYOR: ${JSON.stringify(params.reviseContext)}`
    : ''
}

YANIT FORMATI (YALNIZCA GEÇERLİ JSON):
{
  "reply": "Kullanıcıya gösterilecek sıcak ve net Türkçe yanıt",
  "proposal": null veya {
    "type": "desteklenen_tur",
    "summary": "Tek cümlelik net değişiklik özeti",
    "team_id": "takım id",
    "team_name": "takım adı",
    "field_label": "Değişecek alan (ör. Proje Konusu & Yol Haritası)",
    "before_value": "Önceki kısa değer",
    "after_value": "Yeni kısa değer",
    "rationale": "Kısa gerekçe",
    "payload": { ... }
  },
  "document_draft": null veya { ... }
}`;

  const safeHistory = params.history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Kullanıcı' : 'Asistan'}: ${m.content.slice(0, 600)}`)
    .join('\n');

  const userContent = `${safeHistory ? `ÖNCEKİ KONUŞMA:\n${safeHistory}\n\n` : ''}KULLANICI MESAJI:\n${
    useUnmaskedLocal ? params.message : scrubPII(params.message).cleaned
  }`;

  let rawText = '';
  let provider = 'Yerel Yanıt';

  if (isLocalStrata && local) {
    const baseUrl = validateStrataBaseUrl(local.baseUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 120000);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${local.apiKey}`,
        },
        body: JSON.stringify({
          model: local.model || 'default',
          temperature: 0.35,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Strata HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawText = data?.choices?.[0]?.message?.content?.trim() || '';
      provider = `Strata (${local.model || 'yerel'})`;
    } finally {
      clearTimeout(timeout);
    }
  } else if (process.env.GEMINI_API_KEY?.trim()) {
    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY.trim(),
        httpOptions: {
          timeout: 18000,
          headers: { 'User-Agent': 'aistudio-build' },
        },
      });
      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemPrompt,
          input: userContent,
          store: false,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Gemini yanıt süresi aşıldı')), 18500),
        ),
      ]);
      rawText = extractInteractionText(interaction);
      provider = 'Gemini (Önizleme)';
    } catch (err) {
      console.warn(
        '[Tunga AI] Asistan Gemini çağrısı yedek moda geçti:',
        err instanceof Error ? err.message : err,
      );
      return buildLocalFallbackAssistantResult({
        message: params.message,
        userId: params.user.id,
        permittedTeams: params.permittedTeams,
        permittedStudents: params.permittedStudents,
        reason: 'Yapay zeka servisi geçici olarak meşgul olduğu için yerel bilgi özeti sunuldu',
      });
    }
  } else {
    return buildLocalFallbackAssistantResult({
      message: params.message,
      userId: params.user.id,
      permittedTeams: params.permittedTeams,
      permittedStudents: params.permittedStudents,
    });
  }

  if (!rawText) {
    return buildLocalFallbackAssistantResult({
      message: params.message,
      userId: params.user.id,
      permittedTeams: params.permittedTeams,
      permittedStudents: params.permittedStudents,
    });
  }

  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    const fallbackDoc = wantsPdfDocument(params.message) && rawText
      ? buildGeneratedDocFromDraft({
          draft: {
            title: 'Tunga AI Proje Raporu',
            doc_type: 'Proje Raporu',
            sections: [{ heading: 'Hazırlanan Rapor İçeriği', body: rawText }],
          },
          userId: params.user.id,
          permittedTeams: params.permittedTeams,
        })
      : null;

    return {
      reply: rawText || 'Yanıt alınamadı, lütfen sorunuzu tekrar yazar mısınız?',
      proposal: null,
      document: fallbackDoc,
      provider,
    };
  }

  const reply = String(parsed.reply || '').trim() || rawText;
  let proposal: EditProposal | null = null;
  if (!isStudent && parsed.proposal && typeof parsed.proposal === 'object') {
    const p = parsed.proposal as Record<string, unknown>;
    const type = String(p.type || '') as EditProposalType;
    const teamId = String(p.team_id || '').trim();
    const targetTeam = params.permittedTeams.find((t) => t.id === teamId);
    if (ALLOWED_PROPOSAL_TYPES.has(type) && targetTeam) {
      proposal = {
        id: `prop_${crypto.randomBytes(4).toString('hex')}`,
        type,
        summary: String(p.summary || 'Takım güncellemesi önerisi').slice(0, 220),
        team_id: targetTeam.id,
        team_name: String(p.team_name || targetTeam.team_name).slice(0, 120),
        field_label: String(p.field_label || 'Takım Bilgisi').slice(0, 80),
        before_value: String(p.before_value || '-').slice(0, 200),
        after_value: String(p.after_value || '-').slice(0, 240),
        rationale: String(p.rationale || '').slice(0, 300),
        payload:
          p.payload && typeof p.payload === 'object'
            ? (p.payload as Record<string, unknown>)
            : {},
      };
    }
  }

  let document: GeneratedDocument | null = null;
  if (parsed.document_draft && typeof parsed.document_draft === 'object') {
    document = buildGeneratedDocFromDraft({
      draft: parsed.document_draft as Record<string, unknown>,
      userId: params.user.id,
      permittedTeams: params.permittedTeams,
    });
  } else if (wantsPdfDocument(params.message) && reply) {
    const firstTeam = params.permittedTeams[0];
    document = buildGeneratedDocFromDraft({
      draft: {
        title: firstTeam?.project_title || `${firstTeam?.team_name || 'Proje'} Ön Değerlendirme Raporu`,
        doc_type: firstTeam?.roadmap?.format_overview.document_type || 'Ön Değerlendirme Raporu',
        team_id: firstTeam?.id,
        competition_name: firstTeam?.roadmap?.competition_name || firstTeam?.track,
        sections: [{ heading: 'Hazırlanan Rapor İçeriği', body: reply }],
      },
      userId: params.user.id,
      permittedTeams: params.permittedTeams,
    });
  }

  return { reply, proposal, document, provider };
}
