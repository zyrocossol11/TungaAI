import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import type {
  EditProposal,
  EditProposalType,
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
]);

export interface ApplyProposalResult {
  ok: boolean;
  error?: string;
  team?: TeamRecord;
  previousTeamSnapshot?: TeamRecord;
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
): ApplyProposalResult {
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

export async function chatWithAssistant(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  reviseContext?: EditProposal | null;
  user: PublicStaffUser;
  permittedStudents: StudentRecord[];
  permittedTeams: TeamRecord[];
  rules: HardFilterRules;
}): Promise<{ reply: string; proposal: EditProposal | null; provider: string }> {
  const local = readLocalStrataConfig();
  const isLocalStrata = Boolean(local && local.enabled && local.baseUrl && local.apiKey);
  const useUnmaskedLocal = isLocalStrata && Boolean(local?.sendUnmasked);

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
          phases: t.roadmap.phases.map((p) => ({
            order: p.order,
            title: p.title,
            duration: p.duration,
            goal: p.goal.slice(0, 120),
          })),
        }
      : null,
  }));

  const systemPrompt = `Sen "Tunga AI Asistan"sın — öğretmenler ve okul idarecileri için sıcak, net, pratik Türkçe konuşan bir proje danışmanı ve yardımcı chatbotsun.
Normal sohbet sorularını (pedagoji, proje fikirleri, yarışma önerileri, genel sorular) rahatça yanıtla.

KULLANICI: ${params.user.display_name} (${params.user.role === 'admin' ? 'Yönetici' : 'Öğretmen'})
ERİŞİM İZNİ OLAN ÖĞRENCİLER (${studentSummary.length}):
${JSON.stringify(studentSummary)}

ERİŞİM İZNİ OLAN TAKIMLAR (${teamSummary.length}):
${JSON.stringify(teamSummary)}

AKTİF KURALLAR: min ${params.rules.min_team_size}, max ${params.rules.max_team_size} kişi; aynı kademe=${params.rules.same_grade_band}; tamamlayıcı rol=${params.rules.require_complementary_roles}.

KESİN GÜVENLİK KURALI:
- Ham öğrenci verilerini (öğrencinin adı, e-postası, telefonu, okulu, eklediği ham dosya kayıtları) DEĞİŞTİREMEZSİN. Kullanıcı ham öğrenci bilgisini değiştirmeni isterse "proposal": null döndür ve bu verilerin güvenlik gereği kilitli olduğunu nazikçe açıkla.
- Değişiklikleri asla kendiliğinden uygulamış gibi konuşma; kullanıcıya "Aşağıdaki onay kutusundan kabul edebilir, reddedebilir veya revize isteyebilirsiniz." de.

DESTEKLENEN "proposal.type" DEĞERLERİ:
- "rename_team": payload { "team_name": "Yeni Ad" }
- "set_team_status": payload { "status": "approved" | "hold" | "proposed" }
- "add_member": payload { "student_id": "...", "role": "Yazılım|Donanım|Tasarım|Araştırma|Sunum" }
- "remove_member": payload { "student_id": "..." }
- "change_member_role": payload { "student_id": "...", "role": "..." }
- "update_rationale": payload { "rationale": "..." }
- "update_competition_name": payload { "competition_name": "..." }
- "update_roadmap_phase": payload { "phase_order": 1, "title": "...", "duration": "...", "goal": "..." }
- "update_member_task": payload { "student_id": "...", "step_order": 1, "action": "...", "research_topic": "...", "deliverable": "...", "duration": "..." }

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
    "field_label": "Değişecek alan (ör. Takım Üyesi, Rol, Yol Haritası)",
    "before_value": "Önceki kısa değer",
    "after_value": "Yeni kısa değer",
    "rationale": "Kısa gerekçe",
    "payload": { ... }
  }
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
    const ai = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY.trim(),
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemPrompt,
      input: userContent,
      store: false,
      generation_config: { thinking_level: 'low' },
    });
    rawText = interaction.output_text?.trim() || '';
    provider = 'Gemini (Önizleme)';
  } else {
    throw new Error('Aktif yapay zeka bağlantısı bulunamadı. Yönetici panelinden bağlantıyı kontrol edin.');
  }

  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    return {
      reply: rawText || 'Yanıt alınamadı, lütfen sorunuzu tekrar yazar mısınız?',
      proposal: null,
      provider,
    };
  }

  const reply = String(parsed.reply || '').trim() || rawText;
  let proposal: EditProposal | null = null;
  if (parsed.proposal && typeof parsed.proposal === 'object') {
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

  return { reply, proposal, provider };
}
