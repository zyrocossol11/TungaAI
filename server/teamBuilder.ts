import crypto from 'node:crypto';
import type {
  GradeBand,
  RoleType,
  StoreSchema,
  StudentRecord,
  TeamRecord,
  TrackType,
} from '../src/types';

export interface ManualTeamInput {
  team_name?: string;
  member_ids?: string[];
  roles?: Record<string, string>;
  project_title?: string;
  project_purpose?: string;
  project_topic?: string;
  track?: TrackType;
  grade_band?: GradeBand;
  auto_approve?: boolean;
}

const DEFAULT_TOPICS_BY_TRACK: Record<TrackType, Array<{ title: string; topic: string; purpose: string }>> = {
  Teknofest: [
    {
      title: 'Akıllı Çevre ve Afet Erken Uyarı Sistemi',
      topic: 'Nesnelerin İnterneti ve Yapay Zeka Tabanlı Erken Tespit',
      purpose: 'Afet ve çevre risklerini sensör verileriyle gerçek zamanlı analiz ederek erken uyarı üretmek.',
    },
    {
      title: 'Otonom Görev ve Görüntü İşleme Platformu',
      topic: 'Gömülü Sistemler ve Bilgisayarlı Görü',
      purpose: 'Zorlu saha koşullarında insan müdahalesini azaltan güvenli ve modüler bir otonom çözüm geliştirmek.',
    },
  ],
  TÜBİTAK: [
    {
      title: 'Sürdürülebilir Malzeme ve Veri Analizi Çalışması',
      topic: 'Çevre Bilimleri ve İstatistiksel Modelleme',
      purpose: 'Doğal veya atık kaynakların yeniden değerlendirilmesini deneysel veriler ve tahmin modelleriyle doğrulamak.',
    },
  ],
  BİLSEM: [
    {
      title: 'Okul ve Kent Yaşamı İçin Akıllı Tasarım',
      topic: 'Enerji Verimliliği ve Günlük Yaşam Teknolojileri',
      purpose: 'Öğrencilerin ve toplumun günlük yaşamda karşılaştığı somut bir soruna ölçülebilir, sürdürülebilir bir prototip üretmek.',
    },
  ],
};

function shortTitleFromTopic(topic: string): string {
  const words = topic
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 4);
  if (words.length === 0) return 'Yenilikçi Proje';
  return words.map((w) => w[0].toLocaleUpperCase('tr-TR') + w.slice(1)).join(' ');
}

export function buildManualTeamRecord(params: {
  store: StoreSchema;
  permittedStudents: StudentRecord[];
  input: ManualTeamInput;
}): { team: TeamRecord; autoPickedCount: number } {
  const { store, permittedStudents, input } = params;
  const now = new Date().toISOString();
  const permittedMap = new Map(permittedStudents.map((s) => [s.id, s]));

  // Determine explicit member IDs (even 1 student is valid!)
  const explicitIds = Array.isArray(input.member_ids)
    ? Array.from(
        new Set(
          input.member_ids
            .map((id) => String(id).trim())
            .filter((id) => permittedMap.has(id)),
        ),
      )
    : [];

  let chosenStudents: StudentRecord[] = explicitIds
    .map((id) => permittedMap.get(id)!)
    .filter(Boolean);

  let autoPickedCount = 0;

  // If user clicked "Takım Oluştur" without picking members, auto-pick complementary unmatched students
  if (chosenStudents.length === 0 && input.member_ids === undefined) {
    const assignedIds = new Set<string>();
    for (const t of store.teams) {
      for (const mid of t.member_ids) assignedIds.add(mid);
    }
    const unmatchedPermitted = permittedStudents.filter((s) => !assignedIds.has(s.id));
    if (unmatchedPermitted.length > 0) {
      const targetTrack = input.track || unmatchedPermitted[0].filter_payload.track;
      const targetGrade = input.grade_band || unmatchedPermitted[0].filter_payload.grade_band;
      const pool = unmatchedPermitted.filter(
        (s) => s.filter_payload.track === targetTrack && s.filter_payload.grade_band === targetGrade,
      );
      const source = pool.length > 0 ? pool : unmatchedPermitted;
      const seenRoles = new Set<string>();
      const picked: StudentRecord[] = [];
      for (const s of source) {
        if (picked.length >= 3) break;
        const primaryRole = s.filter_payload.role_preferences[0] || 'Araştırma';
        if (!seenRoles.has(primaryRole) || picked.length < 2) {
          seenRoles.add(primaryRole);
          picked.push(s);
        }
      }
      chosenStudents = picked;
      autoPickedCount = picked.length;
    }
  }

  const primaryStudent = chosenStudents[0];
  const track: TrackType = input.track || primaryStudent?.filter_payload.track || 'Teknofest';
  const gradeBand: GradeBand = input.grade_band || primaryStudent?.filter_payload.grade_band || 'Lise';

  const rawTitle = String(input.project_title || '').trim().slice(0, 180);
  const rawTopic = String(input.project_topic || '').trim().slice(0, 300);
  const rawPurpose = String(input.project_purpose || '').trim().slice(0, 800);
  const rawTeamName = String(input.team_name || '').trim().slice(0, 120);

  const studentIdeaSeed =
    primaryStudent?.raw_vector_text_fields?.project_idea ||
    primaryStudent?.vector_text_fields?.project_idea ||
    '';

  const presets = DEFAULT_TOPICS_BY_TRACK[track] || DEFAULT_TOPICS_BY_TRACK.Teknofest;
  const fallbackPreset = presets[store.teams.length % presets.length];

  const projectTopic =
    rawTopic ||
    (rawTitle ? `${rawTitle} kapsamında uygulama ve doğrulama` : '') ||
    (rawPurpose ? 'Belirlenen proje amacı doğrultusunda Ar-Ge ve prototip geliştirme' : '') ||
    (studentIdeaSeed ? studentIdeaSeed.slice(0, 180) : fallbackPreset.topic);

  const projectTitle =
    rawTitle ||
    (rawTopic ? shortTitleFromTopic(rawTopic) : '') ||
    (rawPurpose ? shortTitleFromTopic(rawPurpose) : '') ||
    (studentIdeaSeed ? shortTitleFromTopic(studentIdeaSeed) : fallbackPreset.title);

  const projectPurpose =
    rawPurpose ||
    `${projectTitle} çalışması ile ${projectTopic.toLocaleLowerCase('tr-TR')} alanında ölçülebilir ve uygulanabilir bir çözüm geliştirmek.`;

  const teamName =
    rawTeamName ||
    `${shortTitleFromTopic(rawTopic || projectTitle)} Takımı` ||
    `${track} Proje Takımı ${store.teams.length + 1}`;

  const roles: Record<string, string> = {};
  const memberAnonMap: Record<string, string> = {};
  const usedRoles = new Set<string>();
  const fallbackRoleOrder: RoleType[] = ['Yazılım', 'Araştırma', 'Donanım', 'Tasarım', 'Sunum'];

  for (const stu of chosenStudents) {
    const requestedRole = input.roles?.[stu.id]?.trim();
    let assigned = requestedRole || stu.filter_payload.role_preferences.find((r) => !usedRoles.has(r));
    if (!assigned) {
      assigned =
        stu.filter_payload.role_preferences[0] ||
        fallbackRoleOrder.find((r) => !usedRoles.has(r)) ||
        'Araştırma';
    }
    usedRoles.add(assigned);
    roles[stu.id] = assigned;
    memberAnonMap[stu.id] = stu.filter_payload.anon_id;
  }

  // Remove selected students from any previous team so roster stays consistent
  if (chosenStudents.length > 0) {
    const chosenSet = new Set(chosenStudents.map((s) => s.id));
    for (const existing of store.teams) {
      existing.member_ids = existing.member_ids.filter((id) => !chosenSet.has(id));
      for (const sid of chosenSet) {
        delete existing.roles[sid];
      }
    }
    store.teams = store.teams.filter((t) => t.member_ids.length > 0 || t.job_id === 'manual');
    store.unmatched_student_ids = store.unmatched_student_ids.filter((id) => !chosenSet.has(id));
  }

  const memberCount = chosenStudents.length;
  const distinctRoleCount = new Set(Object.values(roles)).size;
  const score =
    memberCount === 0
      ? 80
      : Math.min(98, 76 + distinctRoleCount * 6 + (rawTopic || rawTitle || rawPurpose ? 6 : 0));

  const rationale =
    memberCount > 0
      ? `${teamName}, "${projectTitle}" başlıklı çalışma için ${memberCount} üyeyle (${Array.from(usedRoles).join(', ')}) özel olarak oluşturuldu. Amaç: ${projectPurpose}`
      : `${teamName}, "${projectTitle}" projesi için hazırlanmış çekirdek takım taslağıdır. Takım havuzundan veya doğrudan listeden üye ekleyebilirsiniz.`;

  const team: TeamRecord = {
    id: `team_man_${crypto.randomBytes(4).toString('hex')}`,
    job_id: 'manual',
    team_name: teamName,
    project_title: projectTitle,
    project_purpose: projectPurpose,
    project_topic: projectTopic,
    track,
    grade_band: gradeBand,
    shared_vision_score: score,
    roles,
    member_ids: chosenStudents.map((s) => s.id),
    member_anon_map: memberAnonMap,
    rationale,
    status: input.auto_approve ? 'approved' : 'proposed',
    created_at: now,
    updated_at: now,
    rag_titles: [],
  };

  store.teams.unshift(team);
  return { team, autoPickedCount };
}
