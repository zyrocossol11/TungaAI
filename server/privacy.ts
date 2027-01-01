import crypto from 'node:crypto';
import type { VectorTextFields } from '../src/types';

export function turkishLower(input: string): string {
  return (input || '').toLocaleLowerCase('tr-TR');
}

export function turkishUpper(input: string): string {
  return (input || '').toLocaleUpperCase('tr-TR');
}

/**
 * Formats a real Turkish full name into masked initials:
 * "Çınar Uysal" -> "Ç*** U***"
 * Strips leading/trailing spaces & newlines first, uppercase initials + fixed "***".
 */
export function maskTurkishName(rawName: string): string {
  const cleaned = (rawName || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Ö***';
  return cleaned
    .split(' ')
    .filter(Boolean)
    .map((part) => {
      const firstChar = Array.from(part)[0] || '';
      return `${turkishUpper(firstChar)}***`;
    })
    .join(' ');
}

/**
 * Generates a random, non-sequential ephemeral token like CAND_7F3A.
 */
export function generateAnonId(existing: Set<string> = new Set()): string {
  for (let i = 0; i < 100; i++) {
    const hex = crypto.randomBytes(2).toString('hex').toUpperCase();
    const candidate = `CAND_${hex}`;
    if (!existing.has(candidate)) {
      existing.add(candidate);
      return candidate;
    }
  }
  const fallback = `CAND_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  existing.add(fallback);
  return fallback;
}

export interface ScrubResult {
  cleaned: string;
  warnings: string[];
  replacements: Record<string, number>;
}

const GENERIC_INSTITUTION_WORDS = new Set([
  'bilsem',
  'lisesi',
  'lise',
  'ortaokulu',
  'ortaokul',
  'fen',
  'anadolu',
  'teknik',
  'mesleki',
  'koleji',
  'kolej',
  'okulu',
  'okul',
  'bilim',
  'sanat',
  'merkezi',
  'merkez',
  've',
  'il',
  'ilçe',
  'kurum',
  'vakfı',
  'vakfi',
  'derneği',
  'dernegi',
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNameTokens(realName?: string, institutionName?: string): {
  fullPhrases: string[];
  nameParts: string[];
  institutionParts: string[];
} {
  const fullPhrases: string[] = [];
  const nameParts: string[] = [];
  const institutionParts: string[] = [];

  if (realName && realName.trim().length >= 3) {
    fullPhrases.push(realName.trim());
    const parts = realName
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .map((p) => p.trim())
      .filter((p) => p.length >= 2);
    for (const part of parts) {
      if (part.length >= 3) nameParts.push(part);
    }
  }

  if (institutionName && institutionName.trim().length >= 4) {
    fullPhrases.push(institutionName.trim());
    const parts = institutionName
      .replace(/[,.;:/()\-]+/g, ' ')
      .split(/\s+/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 4 && !GENERIC_INSTITUTION_WORDS.has(turkishLower(p)));
    for (const part of parts) {
      institutionParts.push(part);
    }
  }

  return { fullPhrases, nameParts, institutionParts };
}

/**
 * Mandatory PII Scrubber:
 * - Emails -> [EPOSTA]
 * - Turkish phones (05..., +90...) -> [TEL]
 * - 11-digit T.C./IDs -> [NO]
 * - @handles -> [HESAP]
 * - URLs -> [LINK]
 * - Own real_name and institution_name tokens -> [İSİM] / [KURUM]
 */
export function scrubPII(
  text: string,
  options: { realName?: string; institutionName?: string } = {},
): ScrubResult {
  let cleaned = (text || '').toString();
  const replacements: Record<string, number> = {};
  const warningSet = new Set<string>();

  const bump = (key: string, warningLabel: string) => {
    replacements[key] = (replacements[key] || 0) + 1;
    warningSet.add(warningLabel);
  };

  // 1. Emails
  cleaned = cleaned.replace(
    /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,
    () => {
      bump('email', 'E-posta adresi tespit edildi ve [EPOSTA] ile gizlendi.');
      return '[EPOSTA]';
    },
  );

  // 2. URLs (http/https or www.)
  cleaned = cleaned.replace(
    /(?:https?:\/\/|www\.)[^\s<>"')]+/gi,
    () => {
      bump('url', 'Web bağlantısı tespit edildi ve [LINK] ile gizlendi.');
      return '[LINK]';
    },
  );

  // 3. @handles (after email removal so emails aren't double-matched)
  cleaned = cleaned.replace(
    /(^|[\s(,;:])@([a-zA-Z0-9_.çğıöşüÇĞİÖŞÜ]{2,32})/g,
    (_m, prefix: string) => {
      bump('handle', 'Sosyal medya kullanıcı adı tespit edildi ve [HESAP] ile gizlendi.');
      return `${prefix}[HESAP]`;
    },
  );

  // 4. Turkish mobile / landline numbers (+90..., 0090..., 05xx..., 5xx xxx xx xx)
  cleaned = cleaned.replace(
    /(?:\+90|0090|0)[\s\-().]*(?:5\d{2}|[2-4]\d{2})[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}\b/g,
    () => {
      bump('phone', 'Telefon numarası tespit edildi ve [TEL] ile gizlendi.');
      return '[TEL]';
    },
  );
  // Also catch 10-digit mobile without leading 0 e.g. 532 123 45 67
  cleaned = cleaned.replace(
    /\b5\d{2}[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}\b/g,
    () => {
      bump('phone', 'Telefon numarası tespit edildi ve [TEL] ile gizlendi.');
      return '[TEL]';
    },
  );

  // 5. 11-digit T.C. Kimlik / long numeric IDs
  cleaned = cleaned.replace(/\b\d{11}\b/g, () => {
    bump('tc_id', '11 haneli kimlik/numara tespit edildi ve [NO] ile gizlendi.');
    return '[NO]';
  });

  // 6. Real name and institution name scrubbing (Turkish case-insensitive)
  const { fullPhrases, nameParts, institutionParts } = buildNameTokens(
    options.realName,
    options.institutionName,
  );

  // Replace full phrases first
  for (const phrase of fullPhrases) {
    const isInst = phrase === options.institutionName?.trim();
    const re = new RegExp(escapeRegex(phrase), 'giu');
    cleaned = cleaned.replace(re, () => {
      if (isInst) {
        bump('institution', 'Kurum adı metin içinde tespit edildi ve [KURUM] ile gizlendi.');
        return '[KURUM]';
      }
      bump('name', 'Öğrenci adı metin içinde tespit edildi ve [İSİM] ile gizlendi.');
      return '[İSİM]';
    });
  }

  // Replace individual name tokens (with Turkish suffix awareness: e.g. "Çınar'ın", "Uysal")
  for (const part of nameParts) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegex(part)}(?:'[\\p{L}]+|[’'][\\p{L}]+)?(?![\\p{L}\\p{N}])`,
      'giu',
    );
    cleaned = cleaned.replace(re, () => {
      bump('name', 'Öğrenci adı metin içinde tespit edildi ve [İSİM] ile gizlendi.');
      return '[İSİM]';
    });
  }

  // Replace distinctive institution tokens
  for (const part of institutionParts) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegex(part)}(?:'[\\p{L}]+|[’'][\\p{L}]+)?(?![\\p{L}\\p{N}])`,
      'giu',
    );
    cleaned = cleaned.replace(re, () => {
      bump('institution', 'Kurum adı metin içinde tespit edildi ve [KURUM] ile gizlendi.');
      return '[KURUM]';
    });
  }

  // Turkish lower/upper case double-pass for İ/ı/I mismatches
  if (nameParts.length > 0 || institutionParts.length > 0) {
    const lowerParts = [
      ...nameParts.map((p) => ({ p: turkishLower(p), tag: '[İSİM]', key: 'name', msg: 'Öğrenci adı metin içinde tespit edildi ve [İSİM] ile gizlendi.' })),
      ...institutionParts.map((p) => ({ p: turkishLower(p), tag: '[KURUM]', key: 'institution', msg: 'Kurum adı metin içinde tespit edildi ve [KURUM] ile gizlendi.' })),
    ];
    cleaned = cleaned.replace(/[\p{L}]+(?:'[\p{L}]+|[’'][\p{L}]+)?/gu, (word) => {
      const bare = word.split(/['’]/)[0];
      const lowerBare = turkishLower(bare);
      const hit = lowerParts.find((item) => item.p === lowerBare);
      if (hit) {
        bump(hit.key, hit.msg);
        return hit.tag;
      }
      return word;
    });
  }

  return {
    cleaned: cleaned.replace(/[ \t]{2,}/g, ' ').trim(),
    warnings: Array.from(warningSet),
    replacements,
  };
}

export function scrubVectorFields(
  fields: VectorTextFields,
  options: { realName?: string; institutionName?: string } = {},
): { scrubbed: VectorTextFields; warnings: string[] } {
  const warnings = new Set<string>();
  const project = scrubPII(fields.project_idea || '', options);
  const problem = scrubPII(fields.problem_interest || '', options);
  const team = scrubPII(fields.team_expectation || '', options);
  const portfolio = scrubPII(fields.portfolio_summary || '', options);

  for (const w of [...project.warnings, ...problem.warnings, ...team.warnings, ...portfolio.warnings]) {
    warnings.add(w);
  }

  return {
    scrubbed: {
      project_idea: project.cleaned,
      problem_interest: problem.cleaned,
      team_expectation: team.cleaned,
      portfolio_summary: portfolio.cleaned,
    },
    warnings: Array.from(warnings),
  };
}

export function maskApiKey(apiKey: string): string {
  const trimmed = (apiKey || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('sk-strata-')) return 'sk-strata-••••';
  if (trimmed.startsWith('sk-')) return 'sk-••••';
  return `${trimmed.slice(0, 4)}••••`;
}

export function normalizeSkills(raw: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(/[,;\n|/]+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const cleaned = turkishLower(item.replace(/\s+/g, ' ').trim());
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}
