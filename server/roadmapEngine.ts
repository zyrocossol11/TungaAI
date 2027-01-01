import { GoogleGenAI } from '@google/genai';
import type {
  StudentRecord,
  TeamRecord,
  TeamRoadmap,
  WebSourceRef,
} from '../src/types';
import { maskTurkishName, scrubPII } from './privacy';
import { readLocalStrataConfig } from './store';
import { validateStrataBaseUrl } from './llmAdapter';

/**
 * Strips any potential PII before performing a public web search for competition formats.
 * Guarantees ZERO student names, emails, phones, schools, or raw project ideas ever leave the server.
 */
export function sanitizeCompetitionQuery(
  competitionName: string,
  category?: string,
): { query: string; cleanName: string; cleanCategory: string } {
  const scrubbedName = scrubPII(String(competitionName || '')).cleaned
    .replace(/\[(?:EPOSTA|TEL|NO|HESAP|LINK|İSİM|KURUM)\]/g, '')
    .replace(/\b\d{5,}\b/g, '')
    .replace(/[^\p{L}\p{N}\s\-+./()&]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  const scrubbedCat = scrubPII(String(category || '')).cleaned
    .replace(/\[(?:EPOSTA|TEL|NO|HESAP|LINK|İSİM|KURUM)\]/g, '')
    .replace(/\b\d{5,}\b/g, '')
    .replace(/[^\p{L}\p{N}\s\-+./()&]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);

  const cleanName = scrubbedName || 'Teknofest';
  const cleanCategory = scrubbedCat || 'Proje Yarışması';
  const query = `${cleanName} ${cleanCategory} resmi rapor şablonu değerlendirme kriterleri şartname format`;
  return { query, cleanName, cleanCategory };
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Model geçerli JSON formatında yol haritası döndürmedi.');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
}

/**
 * Fetches public competition/conference format requirements using zero-PII search grounding.
 * Only generic competition name and category are ever sent in the search prompt.
 */
async function lookupCompetitionFormatFromWeb(
  cleanName: string,
  cleanCategory: string,
): Promise<{ notes: string; sources: WebSourceRef[]; webGrounded: boolean }> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    return {
      notes: '',
      sources: [],
      webGrounded: false,
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: { timeout: 12000, headers: { 'User-Agent': 'aistudio-build' } },
    });

    const interaction = await Promise.race([
      ai.interactions.create({
        model: 'gemini-helium',
        input: `Aşağıdaki yarışma veya konferansın güncel resmi başvuru / ön değerlendirme raporu formatını web üzerinden araştır ve Türkçe özetle.
Yarışma/Konferans: ${cleanName}
Kategori/Alan: ${cleanCategory}

Lütfen şunları net maddeler halinde özetle:
1. Rapor veya bildiri türü (ör. ÖTR, ÖAP, Abstract, Paper, Proposal) ve sayfa/kelime sınırları
2. Zorunlu bölüm başlıkları
3. Değerlendirme kriterleri ve puan ağırlıkları (varsa)
4. Diskalifiye veya sık yapılan kritik hata kuralları`,
        tools: [{ type: 'google_search' }],
        store: false,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('Web format araması zaman aşımına uğradı')), 12500),
      ),
    ]);

    const sources: WebSourceRef[] = [];
    const seenUrls = new Set<string>();
    const rawAny = interaction as unknown as {
      output_text?: string;
      outputs?: Array<{
        type?: string;
        text?: string;
        content?: string;
        annotations?: Array<{ type?: string; title?: string; url?: string }>;
        grounding_chunks?: Array<{ web?: { title?: string; uri?: string } }>;
      }>;
      grounding_metadata?: {
        grounding_chunks?: Array<{ web?: { title?: string; uri?: string } }>;
      };
    };

    const collectSource = (title?: string, url?: string) => {
      if (!url || !isSafeHttpUrl(url) || seenUrls.has(url)) return;
      seenUrls.add(url);
      sources.push({
        title: (title || url).slice(0, 120),
        url,
      });
    };

    const textParts: string[] = [];
    for (const out of rawAny.outputs || []) {
      if (typeof out.text === 'string' && out.text.trim()) textParts.push(out.text.trim());
      else if (typeof out.content === 'string' && out.content.trim()) textParts.push(out.content.trim());
      for (const ann of out.annotations || []) {
        if (ann.url) collectSource(ann.title, ann.url);
      }
      for (const chunk of out.grounding_chunks || []) {
        if (chunk.web?.uri) collectSource(chunk.web.title, chunk.web.uri);
      }
    }
    for (const chunk of rawAny.grounding_metadata?.grounding_chunks || []) {
      if (chunk.web?.uri) collectSource(chunk.web.title, chunk.web.uri);
    }

    const notes = String(rawAny.output_text || textParts.join('\n') || '').trim();
    return {
      notes: notes.slice(0, 4500),
      sources: sources.slice(0, 8),
      webGrounded: notes.length > 40,
    };
  } catch (err) {
    console.warn('[Tunga AI] Web format araştırması atlandı:', err instanceof Error ? err.message : err);
    return {
      notes: '',
      sources: [],
      webGrounded: false,
    };
  }
}

export function buildFallbackRoadmap(params: {
  team: TeamRecord;
  members: Array<{ student_id: string; anon_id: string; display_name: string; role: string }>;
  cleanName: string;
  cleanCategory: string;
  webNotes: string;
  sources: WebSourceRef[];
  webGrounded: boolean;
  providerUsed: string;
}): TeamRoadmap {
  const { team, members, cleanName, cleanCategory, webNotes, sources, webGrounded, providerUsed } =
    params;

  const isTubitak = /tübitak|tubitak|2204/i.test(cleanName);
  const isTeknofest = /teknofest/i.test(cleanName);

  const criteria = isTubitak
    ? [
        { criterion: 'Problem / Araştırma Sorusu', weight: '%20', tip: 'Özgün ve ölçülebilir bir araştırma sorusu yazın.' },
        { criterion: 'Yöntem', weight: '%20', tip: 'Veri toplama ve deney adımlarını tekrarlanabilir anlatın.' },
        { criterion: 'Yaratıcılık & Etki', weight: '%30', tip: 'Toplumsal/teknik katkıyı somut verilerle gösterin.' },
        { criterion: 'Sonuçlar & Tartışma', weight: '%30', tip: 'Bulguları literatürle karşılaştırın.' },
      ]
    : isTeknofest
      ? [
          { criterion: 'Özgünlük ve Problem Tanımı', weight: '%20', tip: 'Mevcut çözümlerden farkınızı net belirtin.' },
          { criterion: 'Mühendislik Tasarımı & Alt Sistemler', weight: '%35', tip: 'Blok diyagram, donanım ve yazılım mimarisi ekleyin.' },
          { criterion: 'Analizler, Test ve B Planı', weight: '%25', tip: 'Risk tablosu ve doğrulama metriklerini tanımlayın.' },
          { criterion: 'Takım Yönetimi & İş-Zaman Planı', weight: '%20', tip: 'Gantt çizelgesi ve bütçe tablosu oluşturun.' },
        ]
      : [
          { criterion: 'Problem ve Hedef Netliği', weight: '%25', tip: 'Çözülen sorunu veriyle tanımlayın.' },
          { criterion: 'Yöntem ve Uygulanabilirlik', weight: '%30', tip: 'Zaman planı ve teknik mimariyi detaylandırın.' },
          { criterion: 'Özgünlük ve Etki', weight: '%25', tip: 'Benzer çalışmalardan ayrışan yönü vurgulayın.' },
          { criterion: 'Sunum ve Rapor Kalitesi', weight: '%20', tip: 'Şablona ve sayfa/kelime sınırlarına uyun.' },
        ];

  const memberTasks = members.map((m, idx) => ({
    student_id: m.student_id,
    anon_id: m.anon_id,
    display_name: m.display_name,
    role: m.role,
    steps: [
      {
        order: 1,
        action: `${cleanName} kapsamında ${m.role.toLocaleLowerCase('tr-TR')} sorumluluğunda mevcut örnekleri ve rakip çözümleri tarama`,
        research_topic: `${cleanCategory} alanında son 3 yılın en iyi ${m.role.toLocaleLowerCase('tr-TR')} yaklaşımları`,
        deliverable: 'Kısa literatür/karşılaştırma notu (1 sayfa)',
        duration: '1. Hafta',
      },
      {
        order: 2,
        action: `Takım mimarisinin ${m.role.toLocaleLowerCase('tr-TR')} bölümünü tasarlama ve diğer üyelerle arayüz noktalarını eşitleme`,
        research_topic: `Uygulanabilir araç, sensör, kütüphane veya veri kaynağı seçimi`,
        deliverable: 'Görev tasarım taslağı ve malzeme/araç listesi',
        duration: '2–3. Hafta',
      },
      {
        order: 3,
        action: idx === 0
          ? 'Prototip birleştirme, ön değerlendirme rapor taslağı ve kaynakça kontrolü'
          : `${m.role} çıktılarının test edilmesi ve ön değerlendirme şablonuna işlenmesi`,
        research_topic: 'Doğrulama metrikleri, risk azaltma ve B planı senaryoları',
        deliverable: 'Test kanıtları ve rapora eklenmeye hazır bölüm metni',
        duration: '4–5. Hafta',
      },
    ],
  }));

  const projectContextLine = [
    team.project_title ? `Proje Başlığı: ${team.project_title}` : '',
    team.project_topic ? `Konu: ${team.project_topic}` : '',
    team.project_purpose ? `Amaç: ${team.project_purpose}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    competition_name: cleanName,
    category: cleanCategory,
    summary:
      webNotes.slice(0, 420) ||
      `${team.project_title || team.team_name} için ${cleanName} (${cleanCategory}) sürecine uyumlu aşamalı yol haritası ve ön değerlendirme şablonu.${projectContextLine ? ` (${projectContextLine})` : ''}`,
    generated_at: new Date().toISOString(),
    provider_used: providerUsed,
    web_grounded: webGrounded,
    web_sources: sources,
    format_overview: {
      document_type: isTubitak
        ? 'Ön Araştırma / Proje Raporu (2–20 sayfa)'
        : isTeknofest
          ? 'Ön Tasarım Raporu (ÖTR)'
          : `${cleanName} Ön Değerlendirme / Başvuru Raporu`,
      key_rules: [
        'Tüm bölümlerde güncel şartnamedeki başlık sırası ve yazı tipi korunmalıdır.',
        'Takım içi iş-zaman çizelgesi her üyenin sorumluluğunu açıkça göstermelidir.',
        'Kullanılan tüm kaynaklar standart atıf düzeninde listelenmelidir.',
      ],
      disqualification_warnings: [
        'Şartname izin vermiyorsa okul/kurum veya kişisel marka bilgilerini rapor gövdesine yazmayın.',
        'Eksik etik izin, intihal veya son başvuru saatini kaçırma doğrudan elenme sebebidir.',
      ],
      evaluation_criteria: criteria,
    },
    phases: [
      {
        order: 1,
        title: 'Keşif ve Literatür Taraması',
        duration: '1. Hafta',
        goal: 'Problem tanımını netleştirmek ve şartname gereksinimlerini paylaşmak.',
        deliverables: ['Problem cümlesi', 'Kaynak tarama tablosu', 'Hedef kullanıcı profili'],
      },
      {
        order: 2,
        title: 'Tasarım ve Planlama',
        duration: '2–3. Hafta',
        goal: 'Çözüm mimarisini, iş bölümü tablosunu ve risk planını kesinleştirmek.',
        deliverables: ['Sistem blok diyagramı', 'Rol ve zaman çizelgesi', 'Bütçe / malzeme listesi'],
      },
      {
        order: 3,
        title: 'İlk Prototip ve Veri Toplama',
        duration: '4–5. Hafta',
        goal: 'Temel işlevi gösteren bir çıktı üretip ilk ölçümleri kaydetmek.',
        deliverables: ['Çalışan ilk demo', 'Test ve gözlem tablosu', 'İyileştirme notları'],
      },
      {
        order: 4,
        title: 'Ön Değerlendirme Raporu ve Kontrol',
        duration: '6. Hafta',
        goal: 'Şablona uygun raporu tamamlamak ve değerlendirme kriterleriyle çapraz kontrol yapmak.',
        deliverables: ['Nihai rapor PDF', 'Kaynakça ve ekler', 'Danışman onay kontrolü'],
      },
    ],
    member_tasks: memberTasks,
    pre_evaluation_template: [
      {
        section: '1. Proje Başlığı ve Özet',
        limit_note: 'Kısa ve net (150–250 kelime önerilir)',
        guidance: 'Sorunu, yöntemi, yenilikçi yönü ve beklenen etkiyi tek paragrafta özetleyin.',
        starter_text: `${team.project_title || team.team_name} projesi, ${team.project_topic ? `${team.project_topic} alanında` : '[hedef kitle] için'} ${team.project_purpose || '[temel problem] sorununa yenilikçi bir çözüm'} sunmaktadır.`,
        checklist: ['Hedef kitle net mi?', 'Somut amaç ve ölçülebilir sonuç var mı?', 'Anahtar kelimeler eklendi mi?'],
      },
      {
        section: '2. Problem Tanımı ve Amaç',
        limit_note: '0.5–1 sayfa',
        guidance: 'Gözlem, veri veya güvenilir kaynaklara dayanarak problemin önemini açıklayın.',
        starter_text: `Konu odağı (${team.project_topic || cleanCategory}) çerçevesinde mevcut kısıtlar şunlardır: ... Projemizin temel amacı: ${team.project_purpose || '...'}`,
        checklist: ['Benzer çalışmalar incelendi mi?', 'Kaynak atfı yapıldı mı?'],
      },
      {
        section: '3. Yöntem / Sistem Tasarımı',
        limit_note: '1–3 sayfa',
        guidance: 'Alt sistemleri, iş akışını, görev paylaşımını ve doğrulama yöntemini adım adım yazın.',
        starter_text: 'Çözümümüz [modül 1], [modül 2] ve [modül 3] bileşenlerinden oluşmaktadır.',
        checklist: ['Blok diyagram / akış şeması eklendi mi?', 'Her üyenin görevi belli mi?'],
      },
      {
        section: '4. İş-Zaman Planı, Riskler ve Kaynakça',
        limit_note: '1 sayfa',
        guidance: 'Haftalık ilerleme tablosu, olası aksaklıklara karşı B planı ve kaynakları ekleyin.',
        starter_text: 'Risk: [olası teknik sorun] → Etki: [orta/yüksek] → B Planı: [alternatif çözüm]',
        checklist: ['Gantt / takvim eklendi mi?', 'En az 3 risk ve B planı yazıldı mı?', 'Kaynakça biçimi tutarlı mı?'],
      },
    ],
  };
}

export async function generateTeamRoadmap(params: {
  team: TeamRecord;
  studentsById: Map<string, StudentRecord>;
  competitionName: string;
  category?: string;
  customNotes?: string;
}): Promise<TeamRoadmap> {
  const { query, cleanName, cleanCategory } = sanitizeCompetitionQuery(
    params.competitionName,
    params.category,
  );

  // Step 1: Zero-PII public web lookup for the target competition / conference format
  const webResult = await lookupCompetitionFormatFromWeb(cleanName, cleanCategory);

  // Step 2: Prepare strictly anonymized member descriptions (ZERO real PII sent to LLM)
  const memberList = params.team.member_ids
    .map((id) => {
      const s = params.studentsById.get(id);
      if (!s) return null;
      const role = params.team.roles[id] || s.filter_payload.role_preferences[0] || 'Üye';
      return {
        student_id: id,
        anon_id: params.team.member_anon_map[id] || s.filter_payload.anon_id,
        display_name: maskTurkishName(s.private_vault.real_name),
        role,
        skills: s.filter_payload.skills.slice(0, 8),
        weekly_hours: s.filter_payload.weekly_hours,
        idea_summary: scrubPII(s.vector_text_fields.project_idea || '', {
          realName: s.private_vault.real_name,
          institutionName: s.private_vault.institution_name,
        }).cleaned.slice(0, 260),
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const safeNotes = scrubPII(String(params.customNotes || '')).cleaned.slice(0, 600);

  const safeTitle = scrubPII(String(params.team.project_title || '')).cleaned.slice(0, 180);
  const safePurpose = scrubPII(String(params.team.project_purpose || '')).cleaned.slice(0, 400);
  const safeTopic = scrubPII(String(params.team.project_topic || '')).cleaned.slice(0, 260);

  const prompt = `Sen deneyimli bir proje danışman öğretmenisin. Onaylanmış bir öğrenci takımı için **${cleanName} (${cleanCategory})** yarışması/konferansına özel detaylı, uygulanabilir ve öğretmen/öğrenci dostu bir **yol haritası**, **her öğrencinin sırasıyla ne yapacağı ve ne araştıracağı** listesi ve **formatına uygun ön değerlendirme şablonu** hazırla.

TAKIM (ANONİM):
- Takım Adı: ${params.team.team_name}
${safeTitle ? `- Proje Başlığı: ${safeTitle}` : ''}
${safeTopic ? `- Proje Konusu: ${safeTopic}` : ''}
${safePurpose ? `- Proje Amacı: ${safePurpose}` : ''}
- Kademe: ${params.team.grade_band}
- Uyum Puanı: %${params.team.shared_vision_score}
- Eşleştirme Gerekçesi: ${scrubPII(params.team.rationale).cleaned.slice(0, 500)}
- Üyeler: ${JSON.stringify(memberList, null, 2)}
${safeNotes ? `- Öğretmen Ek Notu: ${safeNotes}` : ''}

WEB'DEN ALINAN GÜNCEL FORMAT ÖZETİ (Sorgu: "${query}"):
${webResult.notes || 'Web özeti alınamadı; bilinen resmi standartlara göre hazırla.'}

KURALLAR:
1. Çıktı YALNIZCA geçerli JSON olmalı.
2. Tüm metinler sade, anlaşılır ve motive edici Türkçe olmalı.
3. "member_tasks" dizisinde TAKIMDAKİ HER ÜYE için kendi "anon_id" ve "role" değeriyle sırasıyla (1, 2, 3...) ne yapacağı, hangi konuyu araştıracağı ve ne teslim edeceği yazılmalı.
4. "pre_evaluation_template" yarışmanın/konferansın gerçek rapor veya başvuru şablonu bölümlerini içermeli.

Beklenen JSON yapısı:
{
  "summary": "string",
  "format_overview": {
    "document_type": "string",
    "key_rules": ["string"],
    "disqualification_warnings": ["string"],
    "evaluation_criteria": [{ "criterion": "string", "weight": "string", "tip": "string" }]
  },
  "phases": [{ "order": 1, "title": "string", "duration": "string", "goal": "string", "deliverables": ["string"] }],
  "member_tasks": [{
    "anon_id": "CAND_XXXX",
    "role": "string",
    "steps": [{ "order": 1, "action": "string", "research_topic": "string", "deliverable": "string", "duration": "string" }]
  }],
  "pre_evaluation_template": [{
    "section": "string",
    "limit_note": "string",
    "guidance": "string",
    "starter_text": "string",
    "checklist": ["string"]
  }]
}`;

  const local = readLocalStrataConfig();
  let rawText = '';
  let providerUsed = 'template';

  try {
    if (local && local.enabled && local.baseUrl && local.apiKey) {
      const baseUrl = validateStrataBaseUrl(local.baseUrl);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 180000);
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${local.apiKey}`,
          },
          body: JSON.stringify({
            model: local.model || 'default',
            temperature: 0.3,
            messages: [
              {
                role: 'system',
                content:
                  'Sen Türkçe yanıt veren uzman bir yarışma ve proje danışmanısın. Yalnızca geçerli JSON üret.',
              },
              { role: 'user', content: prompt },
            ],
          }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`Strata HTTP ${res.status}`);
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        rawText = data?.choices?.[0]?.message?.content?.trim() || '';
        providerUsed = `Strata (${local.model || 'yerel'})`;
      } finally {
        clearTimeout(timeout);
      }
    } else if (process.env.GEMINI_API_KEY?.trim()) {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY.trim(),
        httpOptions: { timeout: 20000, headers: { 'User-Agent': 'aistudio-build' } },
      });
      const interaction = await Promise.race([
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction:
            'Sen Türkçe yanıt veren uzman bir yarışma ve proje danışmanısın. Yalnızca istenen JSON yapısını üret.',
          input: prompt,
          store: false,
        }),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Yol haritası yanıt süresi aşıldı')), 20500),
        ),
      ]);
      const rawObj = interaction as unknown as {
        output_text?: string;
        outputs?: Array<{ text?: string; content?: string }>;
      };
      rawText =
        rawObj.output_text?.trim() ||
        (rawObj.outputs || [])
          .map((o) => o?.text || o?.content || '')
          .filter(Boolean)
          .join('\n')
          .trim();
      providerUsed = 'Gemini (Önizleme)';
    }
  } catch (err) {
    console.warn('[Tunga AI] Yol haritası LLM çağrısı yedek şablona düştü:', err instanceof Error ? err.message : err);
  }

  const fallback = buildFallbackRoadmap({
    team: params.team,
    members: memberList.map((m) => ({
      student_id: m.student_id,
      anon_id: m.anon_id,
      display_name: m.display_name,
      role: m.role,
    })),
    cleanName,
    cleanCategory,
    webNotes: webResult.notes,
    sources: webResult.sources,
    webGrounded: webResult.webGrounded,
    providerUsed,
  });

  if (!rawText) return fallback;

  try {
    const parsed = extractJsonObject(rawText);
    const memberByAnon = new Map(memberList.map((m) => [m.anon_id, m]));
    const rawTasks = Array.isArray(parsed.member_tasks) ? parsed.member_tasks : [];

    const normalizedTasks = memberList.map((m) => {
      const found = rawTasks.find((t) => {
        const obj = t as { anon_id?: string; role?: string };
        return obj?.anon_id === m.anon_id;
      }) as
        | {
            role?: string;
            steps?: Array<{
              order?: number;
              action?: string;
              research_topic?: string;
              deliverable?: string;
              duration?: string;
            }>;
          }
        | undefined;

      const fallbackForMember = fallback.member_tasks.find((f) => f.student_id === m.student_id)!;
      if (!found || !Array.isArray(found.steps) || found.steps.length === 0) {
        return fallbackForMember;
      }

      return {
        student_id: m.student_id,
        anon_id: m.anon_id,
        display_name: memberByAnon.get(m.anon_id)?.display_name || m.display_name,
        role: String(found.role || m.role).slice(0, 80),
        steps: found.steps.slice(0, 8).map((step, i) => ({
          order: Number(step.order) || i + 1,
          action: String(step.action || '').trim() || 'Görev adımı',
          research_topic: String(step.research_topic || '').trim() || 'İlgili alan araştırması',
          deliverable: String(step.deliverable || '').trim() || 'Kısa ilerleme raporu',
          duration: String(step.duration || '').trim() || `${i + 1}. Hafta`,
        })),
      };
    });

    const fo = (parsed.format_overview || {}) as Record<string, unknown>;
    const rawCriteria = Array.isArray(fo.evaluation_criteria) ? fo.evaluation_criteria : [];
    const rawPhases = Array.isArray(parsed.phases) ? parsed.phases : [];
    const rawTemplate = Array.isArray(parsed.pre_evaluation_template)
      ? parsed.pre_evaluation_template
      : [];

    return {
      competition_name: cleanName,
      category: cleanCategory,
      summary: String(parsed.summary || fallback.summary).slice(0, 1200),
      generated_at: new Date().toISOString(),
      provider_used: providerUsed,
      web_grounded: webResult.webGrounded,
      web_sources: webResult.sources,
      format_overview: {
        document_type: String(fo.document_type || fallback.format_overview.document_type),
        key_rules: Array.isArray(fo.key_rules) && fo.key_rules.length > 0
          ? fo.key_rules.map((x) => String(x)).slice(0, 10)
          : fallback.format_overview.key_rules,
        disqualification_warnings:
          Array.isArray(fo.disqualification_warnings) && fo.disqualification_warnings.length > 0
            ? fo.disqualification_warnings.map((x) => String(x)).slice(0, 8)
            : fallback.format_overview.disqualification_warnings,
        evaluation_criteria:
          rawCriteria.length > 0
            ? rawCriteria.slice(0, 8).map((c) => {
                const obj = c as Record<string, unknown>;
                return {
                  criterion: String(obj.criterion || 'Kriter'),
                  weight: String(obj.weight || '-'),
                  tip: String(obj.tip || ''),
                };
              })
            : fallback.format_overview.evaluation_criteria,
      },
      phases:
        rawPhases.length > 0
          ? rawPhases.slice(0, 10).map((p, i) => {
              const obj = p as Record<string, unknown>;
              return {
                order: Number(obj.order) || i + 1,
                title: String(obj.title || `Aşama ${i + 1}`),
                duration: String(obj.duration || `${i + 1}. Hafta`),
                goal: String(obj.goal || ''),
                deliverables: Array.isArray(obj.deliverables)
                  ? obj.deliverables.map((d) => String(d)).slice(0, 8)
                  : [],
              };
            })
          : fallback.phases,
      member_tasks: normalizedTasks,
      pre_evaluation_template:
        rawTemplate.length > 0
          ? rawTemplate.slice(0, 10).map((s) => {
              const obj = s as Record<string, unknown>;
              return {
                section: String(obj.section || 'Bölüm'),
                limit_note: String(obj.limit_note || ''),
                guidance: String(obj.guidance || ''),
                starter_text: String(obj.starter_text || ''),
                checklist: Array.isArray(obj.checklist)
                  ? obj.checklist.map((c) => String(c)).slice(0, 8)
                  : [],
              };
            })
          : fallback.pre_evaluation_template,
    };
  } catch {
    return fallback;
  }
}
