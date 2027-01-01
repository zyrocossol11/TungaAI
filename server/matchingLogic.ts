import type { HardFilterRules, StudentRecord } from '../src/types';

export interface ProposedTeamJSON {
  team_name: string;
  member_ids: string[];
  shared_vision_score: number;
  roles: Record<string, string>;
  rationale: string;
}

export interface MatchingLLMOutput {
  teams: ProposedTeamJSON[];
  unmatched_ids?: string[];
}

export interface MatchingBatchPool {
  label: string;
  grade_band?: string;
  track?: string;
  institution_code?: string;
  students: StudentRecord[];
}

/**
 * Splits students into hard-filter pools and sequential batches (default max 18 students/batch).
 */
export function buildMatchingBatches(
  students: StudentRecord[],
  rules: HardFilterRules,
): MatchingBatchPool[] {
  const maxBatch = Math.max(4, Math.min(25, Math.floor(rules.batch_size || 18)));
  const poolMap = new Map<string, MatchingBatchPool>();

  for (const s of students) {
    const parts: string[] = [];
    if (rules.same_grade_band) parts.push(s.filter_payload.grade_band);
    if (rules.match_track) parts.push(s.filter_payload.track);
    if (rules.same_institution) parts.push(s.filter_payload.institution_code);
    const label = parts.length > 0 ? parts.join(' · ') : 'Genel Havuz';

    const existing = poolMap.get(label);
    if (existing) {
      existing.students.push(s);
    } else {
      poolMap.set(label, {
        label,
        grade_band: rules.same_grade_band ? s.filter_payload.grade_band : undefined,
        track: rules.match_track ? s.filter_payload.track : undefined,
        institution_code: rules.same_institution ? s.filter_payload.institution_code : undefined,
        students: [s],
      });
    }
  }

  const batches: MatchingBatchPool[] = [];
  for (const pool of poolMap.values()) {
    // Keep pools smaller than batch size together, split larger pools evenly
    if (pool.students.length <= maxBatch) {
      batches.push(pool);
    } else {
      const totalChunks = Math.ceil(pool.students.length / maxBatch);
      const chunkSize = Math.ceil(pool.students.length / totalChunks);
      for (let i = 0; i < pool.students.length; i += chunkSize) {
        const partNum = Math.floor(i / chunkSize) + 1;
        batches.push({
          ...pool,
          label: `${pool.label} (Grup ${partNum}/${totalChunks})`,
          students: pool.students.slice(i, i + chunkSize),
        });
      }
    }
  }

  return batches;
}

/**
 * Strips markdown code fences (```json ... ```) and extracts outermost JSON object.
 */
export function stripMarkdownJsonFences(rawText: string): string {
  let text = (rawText || '').trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1);
  }
  return text;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  teams: ProposedTeamJSON[];
  unmatched_ids: string[];
}

/**
 * Strictly validates LLM matching JSON:
 * - Every member_id must exist in submitted batch anonIds
 * - No duplicate member assignments across or within teams
 * - Team size respects min_team_size and max_team_size
 */
export function validateMatchingOutput(
  rawText: string,
  allowedAnonIds: string[],
  rules: HardFilterRules,
): ValidationResult {
  const errors: string[] = [];
  const allowedSet = new Set(allowedAnonIds);
  const cleaned = stripMarkdownJsonFences(rawText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      valid: false,
      errors: [`Geçersiz JSON formatı: ${err instanceof Error ? err.message : 'ayrıştırma hatası'}`],
      teams: [],
      unmatched_ids: [...allowedAnonIds],
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      errors: ['Model yanıtı bir JSON nesnesi olmalıdır.'],
      teams: [],
      unmatched_ids: [...allowedAnonIds],
    };
  }

  const obj = parsed as Record<string, unknown>;
  const rawTeams = Array.isArray(obj.teams) ? obj.teams : [];
  const usedIds = new Set<string>();
  const validTeams: ProposedTeamJSON[] = [];

  for (let i = 0; i < rawTeams.length; i++) {
    const t = rawTeams[i] as Record<string, unknown>;
    if (!t || typeof t !== 'object') {
      errors.push(`Takım #${i + 1} geçersiz nesne.`);
      continue;
    }

    const memberIdsRaw = Array.isArray(t.member_ids) ? t.member_ids : [];
    const memberIds = memberIdsRaw
      .map((id) => String(id || '').trim())
      .filter(Boolean);

    if (memberIds.length < rules.min_team_size || memberIds.length > rules.max_team_size) {
      errors.push(
        `Takım #${i + 1} üye sayısı (${memberIds.length}) izin verilen aralık dışında (${rules.min_team_size}–${rules.max_team_size}).`,
      );
      continue;
    }

    let hasInvalidMember = false;
    const localSeen = new Set<string>();
    for (const id of memberIds) {
      if (!allowedSet.has(id)) {
        errors.push(`Takım #${i + 1} içinde bilinmeyen aday kodu: ${id}`);
        hasInvalidMember = true;
      } else if (localSeen.has(id) || usedIds.has(id)) {
        errors.push(`Aday kodu birden fazla kez atandı: ${id}`);
        hasInvalidMember = true;
      }
      localSeen.add(id);
    }
    if (hasInvalidMember) continue;

    for (const id of memberIds) usedIds.add(id);

    const rawScore = Number(t.shared_vision_score);
    const normalizedScore = Number.isFinite(rawScore)
      ? Math.round(Math.max(0, Math.min(100, rawScore <= 1 ? rawScore * 100 : rawScore)))
      : 75;

    const rolesObj: Record<string, string> = {};
    if (t.roles && typeof t.roles === 'object' && !Array.isArray(t.roles)) {
      for (const [k, v] of Object.entries(t.roles as Record<string, unknown>)) {
        if (memberIds.includes(k)) {
          rolesObj[k] = String(v || 'Üye').trim() || 'Üye';
        }
      }
    }
    for (const id of memberIds) {
      if (!rolesObj[id]) rolesObj[id] = 'Araştırma';
    }

    validTeams.push({
      team_name: String(t.team_name || `Proje Ekibi ${validTeams.length + 1}`).trim(),
      member_ids: memberIds,
      shared_vision_score: normalizedScore,
      roles: rolesObj,
      rationale: String(t.rationale || 'Ortak problem odağı ve tamamlayıcı rol dağılımı.').trim(),
    });
  }

  const unmatched = allowedAnonIds.filter((id) => !usedIds.has(id));

  // Strict failure only if errors occurred and no usable teams or duplicates/hallucinated IDs occurred
  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      teams: validTeams,
      unmatched_ids: unmatched,
    };
  }

  return {
    valid: true,
    errors: [],
    teams: validTeams,
    unmatched_ids: unmatched,
  };
}

/**
 * Safe CSV cell formatting with Excel/Apple Numbers formula-injection neutralization.
 */
export function escapeCsvCell(value: unknown): string {
  let str = String(value ?? '');
  // Neutralize formula injection characters
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildUtf8BomCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map(escapeCsvCell).join(',');
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(','));
  return '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
}
