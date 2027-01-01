export function turkishLowerClient(input: string): string {
  return (input || '').toLocaleLowerCase('tr-TR');
}

export function turkishUpperClient(input: string): string {
  return (input || '').toLocaleUpperCase('tr-TR');
}

export function maskTurkishNameClient(rawName: string): string {
  const cleaned = (rawName || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Ö***';
  return cleaned
    .split(' ')
    .filter(Boolean)
    .map((part) => `${turkishUpperClient(Array.from(part)[0] || '')}***`)
    .join(' ');
}

export function makePreviewAnonId(seedStr: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    hash ^= seedStr.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hex = (hash >>> 0).toString(16).toUpperCase().padStart(4, '0').slice(-4);
  return `CAND_${hex}`;
}

export interface ClientScrubResult {
  cleaned: string;
  warnings: string[];
}

export function scrubPiiClient(
  text: string,
  options: { realName?: string; institutionName?: string } = {},
): ClientScrubResult {
  let cleaned = (text || '').toString();
  const warnings = new Set<string>();

  cleaned = cleaned.replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, () => {
    warnings.add('E-posta adresi [EPOSTA] ile gizlenecek.');
    return '[EPOSTA]';
  });
  cleaned = cleaned.replace(/(?:https?:\/\/|www\.)[^\s<>"')]+/gi, () => {
    warnings.add('Web bağlantısı [LINK] ile gizlenecek.');
    return '[LINK]';
  });
  cleaned = cleaned.replace(/(^|[\s(,;:])@([a-zA-Z0-9_.çğıöşüÇĞİÖŞÜ]{2,32})/g, (_m, p: string) => {
    warnings.add('Sosyal medya hesabı [HESAP] ile gizlenecek.');
    return `${p}[HESAP]`;
  });
  cleaned = cleaned.replace(
    /(?:\+90|0090|0)[\s\-().]*(?:5\d{2}|[2-4]\d{2})[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}\b/g,
    () => {
      warnings.add('Telefon numarası [TEL] ile gizlenecek.');
      return '[TEL]';
    },
  );
  cleaned = cleaned.replace(/\b5\d{2}[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}\b/g, () => {
    warnings.add('Telefon numarası [TEL] ile gizlenecek.');
    return '[TEL]';
  });
  cleaned = cleaned.replace(/\b\d{11}\b/g, () => {
    warnings.add('11 haneli numara [NO] ile gizlenecek.');
    return '[NO]';
  });

  const escapeReg = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const genericInst = new Set(['bilsem', 'lisesi', 'lise', 'ortaokulu', 'ortaokul', 'fen', 'anadolu', 'koleji', 'okulu', 'okul', 'merkezi', 'bilim', 'sanat', 'kurum']);

  if (options.realName && options.realName.trim().length >= 3) {
    const parts = options.realName
      .replace(/\s+/g, ' ')
      .trim()
      .split(' ')
      .filter((p) => p.length >= 3);
    for (const part of parts) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeReg(part)}(?:'[\\p{L}]+|[’'][\\p{L}]+)?(?![\\p{L}\\p{N}])`, 'giu');
      if (re.test(cleaned)) {
        warnings.add('Öğrenci adı metin içinde tespit edildi ([İSİM]).');
        cleaned = cleaned.replace(re, '[İSİM]');
      }
    }
  }

  if (options.institutionName && options.institutionName.trim().length >= 4) {
    const parts = options.institutionName
      .replace(/[,.;:/()\-]+/g, ' ')
      .split(/\s+/)
      .filter((p) => p.length >= 4 && !genericInst.has(turkishLowerClient(p)));
    for (const part of parts) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeReg(part)}(?:'[\\p{L}]+|[’'][\\p{L}]+)?(?![\\p{L}\\p{N}])`, 'giu');
      if (re.test(cleaned)) {
        warnings.add('Kurum adı metin içinde tespit edildi ([KURUM]).');
        cleaned = cleaned.replace(re, '[KURUM]');
      }
    }
  }

  return { cleaned: cleaned.replace(/[ \t]{2,}/g, ' ').trim(), warnings: Array.from(warnings) };
}
