import type { RegulationChunk, RegulationDoc, StudentRecord } from '../src/types';
import { turkishLower } from './privacy';

const TURKISH_STOPWORDS = new Set([
  've', 'ile', 'bir', 'bu', 'şu', 'o', 'de', 'da', 'ki', 'mi', 'mı', 'mu', 'mü',
  'için', 'gibi', 'daha', 'çok', 'en', 'ama', 'fakat', 'ancak', 'veya', 'ya',
  'hem', 'ise', 'olarak', 'olan', 'olmak', 'kadar', 'sonra', 'önce', 'üzerine',
  'göre', 'her', 'tüm', 'bütün', 'hiç', 'bazı', 'kendi', 'bizi', 'biz', 'ben',
  'sen', 'siz', 'onlar', 'var', 'yok', 'ne', 'nasıl', 'neden', 'hangi', 'kim',
  'iletişim', 'projesi', 'proje', 'takım', 'ekip', 'öğrenci', 'çalışmak',
  'istiyorum', 'istiyoruz', 'amacı', 'ilgi', 'eposta', 'tel', 'no', 'hesap', 'link',
  'isim', 'kurum',
]);

/**
 * Light Turkish suffix stripping for better TF-IDF recall without external deps.
 */
function lightTurkishStem(word: string): string {
  let w = word;
  if (w.length <= 4) return w;
  const suffixes = [
    'larından', 'lerinden', 'larımız', 'lerimiz', 'larıyla', 'leriyle',
    'larının', 'lerinin', 'ndaki', 'ndeki', 'daki', 'deki', 'taki', 'teki',
    'lardan', 'lerden', 'ların', 'lerin', 'ları', 'leri', 'ması', 'mesi',
    'acak', 'ecek', 'ıyor', 'iyor', 'uyor', 'üyor', 'dığı', 'diği', 'duğu', 'düğü',
    'sını', 'sini', 'sunu', 'sünü', 'yla', 'yle', 'nda', 'nde', 'ndan', 'nden',
    'dan', 'den', 'tan', 'ten', 'lar', 'ler', 'lik', 'lık', 'luk', 'lük',
    'sız', 'siz', 'suz', 'süz', 'mak', 'mek', 'yor', 'mış', 'miş', 'muş', 'müş',
    'nin', 'nın', 'nun', 'nün', 'dir', 'dır', 'dur', 'dür', 'tir', 'tır', 'tur', 'tür',
    'na', 'ne', 'ya', 'ye', 'la', 'le', 'da', 'de', 'ta', 'te', 'in', 'ın', 'un', 'ün',
  ];
  for (const suf of suffixes) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  return w;
}

export function tokenizeTurkish(text: string): string[] {
  const lower = turkishLower(text || '')
    .replace(/\[(?:eposta|tel|no|hesap|link|isim|i̇sim|kurum)\]/giu, ' ');
  const matches = lower.match(/[\p{L}\p{N}]{2,}/gu) || [];
  const tokens: string[] = [];
  for (const raw of matches) {
    if (TURKISH_STOPWORDS.has(raw)) continue;
    if (/^\d+$/.test(raw)) continue;
    tokens.push(lightTurkishStem(raw));
  }
  return tokens;
}

export type SparseVector = Map<string, number>;

export interface VectorIndex {
  idf: Map<string, number>;
  vectors: Map<string, SparseVector>;
}

export function buildTfIdfIndex(docs: Array<{ id: string; text: string }>): VectorIndex {
  const df = new Map<string, number>();
  const docTermCounts = new Map<string, Map<string, number>>();
  const docLengths = new Map<string, number>();

  for (const doc of docs) {
    const tokens = tokenizeTurkish(doc.text);
    const counts = new Map<string, number>();
    for (const token of tokens) {
      counts.set(token, (counts.get(token) || 0) + 1);
    }
    docTermCounts.set(doc.id, counts);
    docLengths.set(doc.id, Math.max(tokens.length, 1));
    for (const term of counts.keys()) {
      df.set(term, (df.get(term) || 0) + 1);
    }
  }

  const N = Math.max(docs.length, 1);
  const idf = new Map<string, number>();
  for (const [term, count] of df.entries()) {
    idf.set(term, Math.log((N + 1) / (count + 1)) + 1);
  }

  const vectors = new Map<string, SparseVector>();
  for (const doc of docs) {
    const counts = docTermCounts.get(doc.id)!;
    const len = docLengths.get(doc.id)!;
    const vec: SparseVector = new Map();
    let normSq = 0;
    for (const [term, count] of counts.entries()) {
      const weight = (count / len) * (idf.get(term) || 1);
      vec.set(term, weight);
      normSq += weight * weight;
    }
    const norm = Math.sqrt(normSq);
    if (norm > 0) {
      for (const [term, weight] of vec.entries()) {
        vec.set(term, weight / norm);
      }
    }
    vectors.set(doc.id, vec);
  }

  return { idf, vectors };
}

export function vectorizeQuery(text: string, idf: Map<string, number>): SparseVector {
  const tokens = tokenizeTurkish(text);
  const counts = new Map<string, number>();
  for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
  const len = Math.max(tokens.length, 1);
  const vec: SparseVector = new Map();
  let normSq = 0;
  for (const [term, count] of counts.entries()) {
    const termIdf = idf.get(term);
    if (!termIdf) continue;
    const weight = (count / len) * termIdf;
    vec.set(term, weight);
    normSq += weight * weight;
  }
  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (const [term, weight] of vec.entries()) {
      vec.set(term, weight / norm);
    }
  }
  return vec;
}

export function cosineSimilarity(a: SparseVector, b: SparseVector): number {
  let dot = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const [term, weight] of small.entries()) {
    const other = large.get(term);
    if (other !== undefined) {
      dot += weight * other;
    }
  }
  return Math.max(0, Math.min(1, dot));
}

/**
 * 1 student = 1 vector text representation (sanitized only, never raw PII).
 */
export function buildStudentVectorText(student: StudentRecord): string {
  const { vector_text_fields: v, filter_payload: f } = student;
  return [
    f.track,
    f.role_preferences.join(' '),
    f.skills.join(' '),
    v.project_idea,
    v.problem_interest,
    v.team_expectation,
    v.portfolio_summary,
  ]
    .filter(Boolean)
    .join(' ');
}

/**
 * Splits public regulation text into 500–800 character chunks with natural sentence boundaries.
 */
export function chunkRegulationText(
  regulationId: string,
  rawText: string,
  targetMin = 500,
  targetMax = 800,
): RegulationChunk[] {
  const normalized = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  if (normalized.length <= targetMax) {
    return [{ id: `${regulationId}_c0`, regulation_id: regulationId, index: 0, text: normalized }];
  }

  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const chunks: RegulationChunk[] = [];
  let buffer = '';

  const pushChunk = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    chunks.push({
      id: `${regulationId}_c${chunks.length}`,
      regulation_id: regulationId,
      index: chunks.length,
      text: trimmed,
    });
  };

  for (const para of paragraphs) {
    if (!buffer) {
      if (para.length <= targetMax) {
        buffer = para;
      } else {
        // Split long paragraph by sentences
        const sentences = para.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [para];
        for (const s of sentences) {
          const cleanS = s.trim();
          if (!cleanS) continue;
          if ((buffer + ' ' + cleanS).trim().length <= targetMax) {
            buffer = (buffer + ' ' + cleanS).trim();
          } else {
            if (buffer) pushChunk(buffer);
            if (cleanS.length <= targetMax) {
              buffer = cleanS;
            } else {
              // Hard slice if single sentence > targetMax
              let pos = 0;
              while (pos < cleanS.length) {
                const slice = cleanS.slice(pos, pos + targetMax);
                pushChunk(slice);
                pos += targetMax - 80;
              }
              buffer = '';
            }
          }
        }
      }
      continue;
    }

    if ((buffer + '\n\n' + para).length <= targetMax) {
      buffer = `${buffer}\n\n${para}`;
    } else if (buffer.length >= targetMin) {
      pushChunk(buffer);
      buffer = para.length <= targetMax ? para : '';
      if (!buffer) {
        let pos = 0;
        while (pos < para.length) {
          pushChunk(para.slice(pos, pos + targetMax));
          pos += targetMax - 80;
        }
      }
    } else {
      const combined = `${buffer} ${para}`;
      if (combined.length <= targetMax + 100) {
        pushChunk(combined);
        buffer = '';
      } else {
        pushChunk(buffer);
        buffer = para.slice(0, targetMax);
        let pos = targetMax - 80;
        while (pos < para.length) {
          pushChunk(para.slice(pos, pos + targetMax));
          pos += targetMax - 80;
        }
        buffer = '';
      }
    }
  }

  if (buffer) pushChunk(buffer);
  return chunks;
}

export interface RetrievedChunk {
  regulation_id: string;
  title: string;
  chunk_id: string;
  text: string;
  score: number;
}

/**
 * Retrieves top K (3-4) relevant regulation chunks using local TF-IDF cosine similarity.
 */
export function retrieveRelevantChunks(
  queryText: string,
  regulations: RegulationDoc[],
  trackFilter?: string,
  topK = 4,
): RetrievedChunk[] {
  const allChunks: Array<{ doc: RegulationDoc; chunk: RegulationChunk }> = [];
  for (const reg of regulations) {
    if (trackFilter && reg.track !== 'Genel' && reg.track !== trackFilter) continue;
    for (const chunk of reg.chunks) {
      allChunks.push({ doc: reg, chunk });
    }
  }
  // If track filter yielded nothing, fall back to all chunks
  if (allChunks.length === 0) {
    for (const reg of regulations) {
      for (const chunk of reg.chunks) {
        allChunks.push({ doc: reg, chunk });
      }
    }
  }
  if (allChunks.length === 0) return [];

  const index = buildTfIdfIndex(
    allChunks.map(({ doc, chunk }) => ({
      id: chunk.id,
      text: `${doc.title} ${doc.track} ${chunk.text}`,
    })),
  );
  const qVec = vectorizeQuery(queryText, index.idf);

  const scored = allChunks.map(({ doc, chunk }) => {
    const cVec = index.vectors.get(chunk.id)!;
    const score = cosineSimilarity(qVec, cVec);
    return {
      regulation_id: doc.id,
      title: doc.title,
      chunk_id: chunk.id,
      text: chunk.text,
      score: Math.round(score * 1000) / 1000,
    };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

/**
 * Computes pairwise student similarity hints (1 student = 1 vector) within a batch.
 */
export function computeBatchSimilaritySummary(
  students: StudentRecord[],
  anonMap: Map<string, string>,
): Array<{ pair: [string, string]; similarity: number }> {
  if (students.length < 2) return [];
  const index = buildTfIdfIndex(
    students.map((s) => ({ id: s.id, text: buildStudentVectorText(s) })),
  );
  const pairs: Array<{ pair: [string, string]; similarity: number }> = [];
  for (let i = 0; i < students.length; i++) {
    const aVec = index.vectors.get(students[i].id)!;
    const aAnon = anonMap.get(students[i].id) || students[i].filter_payload.anon_id;
    for (let j = i + 1; j < students.length; j++) {
      const bVec = index.vectors.get(students[j].id)!;
      const bAnon = anonMap.get(students[j].id) || students[j].filter_payload.anon_id;
      const sim = cosineSimilarity(aVec, bVec);
      if (sim >= 0.08) {
        pairs.push({
          pair: [aAnon, bAnon],
          similarity: Math.round(sim * 100) / 100,
        });
      }
    }
  }
  pairs.sort((a, b) => b.similarity - a.similarity);
  return pairs.slice(0, 20);
}
