// server.ts
import "dotenv/config";
import crypto4 from "node:crypto";
import fs3 from "node:fs";
import path4 from "node:path";
import express from "express";
import multer from "multer";

// src/types.ts
var ALL_ROLES = ["Yaz\u0131l\u0131m", "Donan\u0131m", "Tasar\u0131m", "Ara\u015Ft\u0131rma", "Sunum"];
var ALL_GRADE_BANDS = ["Ortaokul", "Lise"];
var ALL_TRACKS = ["Teknofest", "B\u0130LSEM", "T\xDCB\u0130TAK"];

// server/documentParser.ts
import path from "node:path";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
var ALLOWED_DOC_EXTS = /* @__PURE__ */ new Set([".pdf", ".docx", ".txt", ".md"]);
async function extractTextFromDocument(buffer, originalName) {
  const safeName = path.basename(originalName || "belge.txt");
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_DOC_EXTS.has(ext)) {
    throw new Error("Desteklenmeyen dosya t\xFCr\xFC. Sadece PDF, DOCX, TXT veya MD y\xFCkleyebilirsiniz.");
  }
  if (ext === ".txt" || ext === ".md") {
    const text = buffer.toString("utf8").replace(/^\uFEFF/, "").trim();
    if (!text) throw new Error("Y\xFCklenen metin dosyas\u0131 bo\u015F.");
    return { text, fileName: safeName, ext };
  }
  if (ext === ".docx") {
    const result = await mammoth.extractRawText({ buffer });
    const text = (result.value || "").trim();
    if (!text) throw new Error("DOCX dosyas\u0131ndan okunabilir metin \xE7\u0131kar\u0131lamad\u0131.");
    return { text, fileName: safeName, ext };
  }
  if (ext === ".pdf") {
    const parser = new PDFParse({ data: buffer });
    try {
      const result = await parser.getText();
      const text = (result.text || "").trim();
      if (!text) {
        throw new Error("PDF taranm\u0131\u015F g\xF6rsel olabilir; okunabilir metin bulunamad\u0131. Metni yap\u0131\u015Ft\u0131rarak ekleyebilirsiniz.");
      }
      return { text, fileName: safeName, ext };
    } finally {
      await parser.destroy().catch(() => {
      });
    }
  }
  throw new Error("Dosya okunamad\u0131.");
}

// server/llmAdapter.ts
import { GoogleGenAI } from "@google/genai";

// server/privacy.ts
import crypto from "node:crypto";
function turkishLower(input) {
  return (input || "").toLocaleLowerCase("tr-TR");
}
function turkishUpper(input) {
  return (input || "").toLocaleUpperCase("tr-TR");
}
function maskTurkishName(rawName) {
  const cleaned = (rawName || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return "\xD6***";
  return cleaned.split(" ").filter(Boolean).map((part) => {
    const firstChar = Array.from(part)[0] || "";
    return `${turkishUpper(firstChar)}***`;
  }).join(" ");
}
function generateAnonId(existing = /* @__PURE__ */ new Set()) {
  for (let i = 0; i < 100; i++) {
    const hex = crypto.randomBytes(2).toString("hex").toUpperCase();
    const candidate = `CAND_${hex}`;
    if (!existing.has(candidate)) {
      existing.add(candidate);
      return candidate;
    }
  }
  const fallback = `CAND_${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  existing.add(fallback);
  return fallback;
}
var GENERIC_INSTITUTION_WORDS = /* @__PURE__ */ new Set([
  "bilsem",
  "lisesi",
  "lise",
  "ortaokulu",
  "ortaokul",
  "fen",
  "anadolu",
  "teknik",
  "mesleki",
  "koleji",
  "kolej",
  "okulu",
  "okul",
  "bilim",
  "sanat",
  "merkezi",
  "merkez",
  "ve",
  "il",
  "il\xE7e",
  "kurum",
  "vakf\u0131",
  "vakfi",
  "derne\u011Fi",
  "dernegi"
]);
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function buildNameTokens(realName, institutionName) {
  const fullPhrases = [];
  const nameParts = [];
  const institutionParts = [];
  if (realName && realName.trim().length >= 3) {
    fullPhrases.push(realName.trim());
    const parts = realName.replace(/\s+/g, " ").trim().split(" ").map((p) => p.trim()).filter((p) => p.length >= 2);
    for (const part of parts) {
      if (part.length >= 3) nameParts.push(part);
    }
  }
  if (institutionName && institutionName.trim().length >= 4) {
    fullPhrases.push(institutionName.trim());
    const parts = institutionName.replace(/[,.;:/()\-]+/g, " ").split(/\s+/).map((p) => p.trim()).filter((p) => p.length >= 4 && !GENERIC_INSTITUTION_WORDS.has(turkishLower(p)));
    for (const part of parts) {
      institutionParts.push(part);
    }
  }
  return { fullPhrases, nameParts, institutionParts };
}
function scrubPII(text, options = {}) {
  let cleaned = (text || "").toString();
  const replacements = {};
  const warningSet = /* @__PURE__ */ new Set();
  const bump = (key, warningLabel) => {
    replacements[key] = (replacements[key] || 0) + 1;
    warningSet.add(warningLabel);
  };
  cleaned = cleaned.replace(
    /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g,
    () => {
      bump("email", "E-posta adresi tespit edildi ve [EPOSTA] ile gizlendi.");
      return "[EPOSTA]";
    }
  );
  cleaned = cleaned.replace(
    /(?:https?:\/\/|www\.)[^\s<>"')]+/gi,
    () => {
      bump("url", "Web ba\u011Flant\u0131s\u0131 tespit edildi ve [LINK] ile gizlendi.");
      return "[LINK]";
    }
  );
  cleaned = cleaned.replace(
    /(^|[\s(,;:])@([a-zA-Z0-9_.çğıöşüÇĞİÖŞÜ]{2,32})/g,
    (_m, prefix) => {
      bump("handle", "Sosyal medya kullan\u0131c\u0131 ad\u0131 tespit edildi ve [HESAP] ile gizlendi.");
      return `${prefix}[HESAP]`;
    }
  );
  cleaned = cleaned.replace(
    /(?:\+90|0090|0)[\s\-().]*(?:5\d{2}|[2-4]\d{2})[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}\b/g,
    () => {
      bump("phone", "Telefon numaras\u0131 tespit edildi ve [TEL] ile gizlendi.");
      return "[TEL]";
    }
  );
  cleaned = cleaned.replace(
    /\b5\d{2}[\s\-().]*\d{3}[\s\-().]*\d{2}[\s\-().]*\d{2}\b/g,
    () => {
      bump("phone", "Telefon numaras\u0131 tespit edildi ve [TEL] ile gizlendi.");
      return "[TEL]";
    }
  );
  cleaned = cleaned.replace(/\b\d{11}\b/g, () => {
    bump("tc_id", "11 haneli kimlik/numara tespit edildi ve [NO] ile gizlendi.");
    return "[NO]";
  });
  const { fullPhrases, nameParts, institutionParts } = buildNameTokens(
    options.realName,
    options.institutionName
  );
  for (const phrase of fullPhrases) {
    const isInst = phrase === options.institutionName?.trim();
    const re = new RegExp(escapeRegex(phrase), "giu");
    cleaned = cleaned.replace(re, () => {
      if (isInst) {
        bump("institution", "Kurum ad\u0131 metin i\xE7inde tespit edildi ve [KURUM] ile gizlendi.");
        return "[KURUM]";
      }
      bump("name", "\xD6\u011Frenci ad\u0131 metin i\xE7inde tespit edildi ve [\u0130S\u0130M] ile gizlendi.");
      return "[\u0130S\u0130M]";
    });
  }
  for (const part of nameParts) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegex(part)}(?:'[\\p{L}]+|[\u2019'][\\p{L}]+)?(?![\\p{L}\\p{N}])`,
      "giu"
    );
    cleaned = cleaned.replace(re, () => {
      bump("name", "\xD6\u011Frenci ad\u0131 metin i\xE7inde tespit edildi ve [\u0130S\u0130M] ile gizlendi.");
      return "[\u0130S\u0130M]";
    });
  }
  for (const part of institutionParts) {
    const re = new RegExp(
      `(?<![\\p{L}\\p{N}])${escapeRegex(part)}(?:'[\\p{L}]+|[\u2019'][\\p{L}]+)?(?![\\p{L}\\p{N}])`,
      "giu"
    );
    cleaned = cleaned.replace(re, () => {
      bump("institution", "Kurum ad\u0131 metin i\xE7inde tespit edildi ve [KURUM] ile gizlendi.");
      return "[KURUM]";
    });
  }
  if (nameParts.length > 0 || institutionParts.length > 0) {
    const lowerParts = [
      ...nameParts.map((p) => ({ p: turkishLower(p), tag: "[\u0130S\u0130M]", key: "name", msg: "\xD6\u011Frenci ad\u0131 metin i\xE7inde tespit edildi ve [\u0130S\u0130M] ile gizlendi." })),
      ...institutionParts.map((p) => ({ p: turkishLower(p), tag: "[KURUM]", key: "institution", msg: "Kurum ad\u0131 metin i\xE7inde tespit edildi ve [KURUM] ile gizlendi." }))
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
    cleaned: cleaned.replace(/[ \t]{2,}/g, " ").trim(),
    warnings: Array.from(warningSet),
    replacements
  };
}
function scrubVectorFields(fields, options = {}) {
  const warnings = /* @__PURE__ */ new Set();
  const project = scrubPII(fields.project_idea || "", options);
  const problem = scrubPII(fields.problem_interest || "", options);
  const team = scrubPII(fields.team_expectation || "", options);
  const portfolio = scrubPII(fields.portfolio_summary || "", options);
  for (const w of [...project.warnings, ...problem.warnings, ...team.warnings, ...portfolio.warnings]) {
    warnings.add(w);
  }
  return {
    scrubbed: {
      project_idea: project.cleaned,
      problem_interest: problem.cleaned,
      team_expectation: team.cleaned,
      portfolio_summary: portfolio.cleaned
    },
    warnings: Array.from(warnings)
  };
}
function maskApiKey(apiKey) {
  const trimmed = (apiKey || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("sk-strata-")) return "sk-strata-\u2022\u2022\u2022\u2022";
  if (trimmed.startsWith("sk-")) return "sk-\u2022\u2022\u2022\u2022";
  return `${trimmed.slice(0, 4)}\u2022\u2022\u2022\u2022`;
}
function normalizeSkills(raw) {
  const list = Array.isArray(raw) ? raw : raw.split(/[,;\n|/]+/);
  const seen = /* @__PURE__ */ new Set();
  const result = [];
  for (const item of list) {
    const cleaned = turkishLower(item.replace(/\s+/g, " ").trim());
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

// server/store.ts
import fs from "node:fs";
import path2 from "node:path";

// server/vectorEngine.ts
var TURKISH_STOPWORDS = /* @__PURE__ */ new Set([
  "ve",
  "ile",
  "bir",
  "bu",
  "\u015Fu",
  "o",
  "de",
  "da",
  "ki",
  "mi",
  "m\u0131",
  "mu",
  "m\xFC",
  "i\xE7in",
  "gibi",
  "daha",
  "\xE7ok",
  "en",
  "ama",
  "fakat",
  "ancak",
  "veya",
  "ya",
  "hem",
  "ise",
  "olarak",
  "olan",
  "olmak",
  "kadar",
  "sonra",
  "\xF6nce",
  "\xFCzerine",
  "g\xF6re",
  "her",
  "t\xFCm",
  "b\xFCt\xFCn",
  "hi\xE7",
  "baz\u0131",
  "kendi",
  "bizi",
  "biz",
  "ben",
  "sen",
  "siz",
  "onlar",
  "var",
  "yok",
  "ne",
  "nas\u0131l",
  "neden",
  "hangi",
  "kim",
  "ileti\u015Fim",
  "projesi",
  "proje",
  "tak\u0131m",
  "ekip",
  "\xF6\u011Frenci",
  "\xE7al\u0131\u015Fmak",
  "istiyorum",
  "istiyoruz",
  "amac\u0131",
  "ilgi",
  "eposta",
  "tel",
  "no",
  "hesap",
  "link",
  "isim",
  "kurum"
]);
function lightTurkishStem(word) {
  let w = word;
  if (w.length <= 4) return w;
  const suffixes = [
    "lar\u0131ndan",
    "lerinden",
    "lar\u0131m\u0131z",
    "lerimiz",
    "lar\u0131yla",
    "leriyle",
    "lar\u0131n\u0131n",
    "lerinin",
    "ndaki",
    "ndeki",
    "daki",
    "deki",
    "taki",
    "teki",
    "lardan",
    "lerden",
    "lar\u0131n",
    "lerin",
    "lar\u0131",
    "leri",
    "mas\u0131",
    "mesi",
    "acak",
    "ecek",
    "\u0131yor",
    "iyor",
    "uyor",
    "\xFCyor",
    "d\u0131\u011F\u0131",
    "di\u011Fi",
    "du\u011Fu",
    "d\xFC\u011F\xFC",
    "s\u0131n\u0131",
    "sini",
    "sunu",
    "s\xFCn\xFC",
    "yla",
    "yle",
    "nda",
    "nde",
    "ndan",
    "nden",
    "dan",
    "den",
    "tan",
    "ten",
    "lar",
    "ler",
    "lik",
    "l\u0131k",
    "luk",
    "l\xFCk",
    "s\u0131z",
    "siz",
    "suz",
    "s\xFCz",
    "mak",
    "mek",
    "yor",
    "m\u0131\u015F",
    "mi\u015F",
    "mu\u015F",
    "m\xFC\u015F",
    "nin",
    "n\u0131n",
    "nun",
    "n\xFCn",
    "dir",
    "d\u0131r",
    "dur",
    "d\xFCr",
    "tir",
    "t\u0131r",
    "tur",
    "t\xFCr",
    "na",
    "ne",
    "ya",
    "ye",
    "la",
    "le",
    "da",
    "de",
    "ta",
    "te",
    "in",
    "\u0131n",
    "un",
    "\xFCn"
  ];
  for (const suf of suffixes) {
    if (w.endsWith(suf) && w.length - suf.length >= 4) {
      w = w.slice(0, -suf.length);
      break;
    }
  }
  return w;
}
function tokenizeTurkish(text) {
  const lower = turkishLower(text || "").replace(/\[(?:eposta|tel|no|hesap|link|isim|i̇sim|kurum)\]/giu, " ");
  const matches = lower.match(/[\p{L}\p{N}]{2,}/gu) || [];
  const tokens = [];
  for (const raw of matches) {
    if (TURKISH_STOPWORDS.has(raw)) continue;
    if (/^\d+$/.test(raw)) continue;
    tokens.push(lightTurkishStem(raw));
  }
  return tokens;
}
function buildTfIdfIndex(docs) {
  const df = /* @__PURE__ */ new Map();
  const docTermCounts = /* @__PURE__ */ new Map();
  const docLengths = /* @__PURE__ */ new Map();
  for (const doc of docs) {
    const tokens = tokenizeTurkish(doc.text);
    const counts = /* @__PURE__ */ new Map();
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
  const idf = /* @__PURE__ */ new Map();
  for (const [term, count] of df.entries()) {
    idf.set(term, Math.log((N + 1) / (count + 1)) + 1);
  }
  const vectors = /* @__PURE__ */ new Map();
  for (const doc of docs) {
    const counts = docTermCounts.get(doc.id);
    const len = docLengths.get(doc.id);
    const vec = /* @__PURE__ */ new Map();
    let normSq = 0;
    for (const [term, count] of counts.entries()) {
      const weight = count / len * (idf.get(term) || 1);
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
function vectorizeQuery(text, idf) {
  const tokens = tokenizeTurkish(text);
  const counts = /* @__PURE__ */ new Map();
  for (const t of tokens) counts.set(t, (counts.get(t) || 0) + 1);
  const len = Math.max(tokens.length, 1);
  const vec = /* @__PURE__ */ new Map();
  let normSq = 0;
  for (const [term, count] of counts.entries()) {
    const termIdf = idf.get(term);
    if (!termIdf) continue;
    const weight = count / len * termIdf;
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
function cosineSimilarity(a, b) {
  let dot = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const [term, weight] of small.entries()) {
    const other = large.get(term);
    if (other !== void 0) {
      dot += weight * other;
    }
  }
  return Math.max(0, Math.min(1, dot));
}
function buildStudentVectorText(student) {
  const { vector_text_fields: v, filter_payload: f } = student;
  return [
    f.track,
    f.role_preferences.join(" "),
    f.skills.join(" "),
    v.project_idea,
    v.problem_interest,
    v.team_expectation,
    v.portfolio_summary
  ].filter(Boolean).join(" ");
}
function chunkRegulationText(regulationId, rawText, targetMin = 500, targetMax = 800) {
  const normalized = (rawText || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (normalized.length <= targetMax) {
    return [{ id: `${regulationId}_c0`, regulation_id: regulationId, index: 0, text: normalized }];
  }
  const paragraphs = normalized.split(/\n{2,}/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);
  const chunks = [];
  let buffer = "";
  const pushChunk = (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    chunks.push({
      id: `${regulationId}_c${chunks.length}`,
      regulation_id: regulationId,
      index: chunks.length,
      text: trimmed
    });
  };
  for (const para of paragraphs) {
    if (!buffer) {
      if (para.length <= targetMax) {
        buffer = para;
      } else {
        const sentences = para.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [para];
        for (const s of sentences) {
          const cleanS = s.trim();
          if (!cleanS) continue;
          if ((buffer + " " + cleanS).trim().length <= targetMax) {
            buffer = (buffer + " " + cleanS).trim();
          } else {
            if (buffer) pushChunk(buffer);
            if (cleanS.length <= targetMax) {
              buffer = cleanS;
            } else {
              let pos = 0;
              while (pos < cleanS.length) {
                const slice = cleanS.slice(pos, pos + targetMax);
                pushChunk(slice);
                pos += targetMax - 80;
              }
              buffer = "";
            }
          }
        }
      }
      continue;
    }
    if ((buffer + "\n\n" + para).length <= targetMax) {
      buffer = `${buffer}

${para}`;
    } else if (buffer.length >= targetMin) {
      pushChunk(buffer);
      buffer = para.length <= targetMax ? para : "";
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
        buffer = "";
      } else {
        pushChunk(buffer);
        buffer = para.slice(0, targetMax);
        let pos = targetMax - 80;
        while (pos < para.length) {
          pushChunk(para.slice(pos, pos + targetMax));
          pos += targetMax - 80;
        }
        buffer = "";
      }
    }
  }
  if (buffer) pushChunk(buffer);
  return chunks;
}
function retrieveRelevantChunks(queryText, regulations, trackFilter, topK = 4) {
  const allChunks = [];
  for (const reg of regulations) {
    if (trackFilter && reg.track !== "Genel" && reg.track !== trackFilter) continue;
    for (const chunk of reg.chunks) {
      allChunks.push({ doc: reg, chunk });
    }
  }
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
      text: `${doc.title} ${doc.track} ${chunk.text}`
    }))
  );
  const qVec = vectorizeQuery(queryText, index.idf);
  const scored = allChunks.map(({ doc, chunk }) => {
    const cVec = index.vectors.get(chunk.id);
    const score = cosineSimilarity(qVec, cVec);
    return {
      regulation_id: doc.id,
      title: doc.title,
      chunk_id: chunk.id,
      text: chunk.text,
      score: Math.round(score * 1e3) / 1e3
    };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}
function computeBatchSimilaritySummary(students, anonMap) {
  if (students.length < 2) return [];
  const index = buildTfIdfIndex(
    students.map((s) => ({ id: s.id, text: buildStudentVectorText(s) }))
  );
  const pairs = [];
  for (let i = 0; i < students.length; i++) {
    const aVec = index.vectors.get(students[i].id);
    const aAnon = anonMap.get(students[i].id) || students[i].filter_payload.anon_id;
    for (let j = i + 1; j < students.length; j++) {
      const bVec = index.vectors.get(students[j].id);
      const bAnon = anonMap.get(students[j].id) || students[j].filter_payload.anon_id;
      const sim = cosineSimilarity(aVec, bVec);
      if (sim >= 0.08) {
        pairs.push({
          pair: [aAnon, bAnon],
          similarity: Math.round(sim * 100) / 100
        });
      }
    }
  }
  pairs.sort((a, b) => b.similarity - a.similarity);
  return pairs.slice(0, 20);
}

// server/seedData.ts
var DEFAULT_RULES = {
  min_team_size: 2,
  max_team_size: 4,
  same_grade_band: true,
  same_institution: false,
  require_complementary_roles: true,
  match_track: true,
  advisor_required: true,
  batch_size: 18
};
var FICTIONAL_STUDENTS = [
  // Lise - Teknofest (4 students forming strong complementary team)
  {
    real_name: "\xC7\u0131nar Uysal",
    email: "cinar.uysal@ornek-okul.edu.tr",
    phone: "0532 101 20 30",
    institution_name: "Kuzey\u015Fehir B\u0130LSEM",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Yaz\u0131l\u0131m", "Ara\u015Ft\u0131rma"],
    skills: ["Python", "OpenCV", "YOLOv8", "ROS2", "Git"],
    weekly_hours: 10,
    project_idea: "Orman yang\u0131nlar\u0131n\u0131 erken tespit eden otonom ke\u015Fif \u0130HA ve termal g\xF6r\xFCnt\xFC s\u0131n\u0131fland\u0131rma yaz\u0131l\u0131m\u0131.",
    problem_interest: "Yang\u0131n ba\u015Flang\u0131c\u0131ndaki duman ve \u0131s\u0131 anomalilerinin uydu \xF6ncesi yerel sens\xF6rle tespiti.",
    team_expectation: "Donan\u0131m ve u\xE7u\u015F kontrol\xFC g\xFC\xE7l\xFC, haftal\u0131k d\xFCzenli sprint yapan uyumlu bir ekip.",
    portfolio_summary: "Ge\xE7en y\u0131l g\xF6r\xFCnt\xFC i\u015Fleme ile tar\u0131m zararl\u0131s\u0131 tespiti prototipi geli\u015Ftirdi."
  },
  {
    real_name: "Defne Karaman",
    email: "defne.karaman@ornek-okul.edu.tr",
    phone: "0533 202 30 40",
    institution_name: "Kuzey\u015Fehir B\u0130LSEM",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Donan\u0131m"],
    skills: ["ESP32", "Pixhawk", "Lehimleme", "PCB", "Termal Sens\xF6r"],
    weekly_hours: 9,
    project_idea: "Hafif g\xF6vdeli otonom \u0130HA \xFCzerinde termal kamera ve LoRa haberle\u015Fme mod\xFCl\xFC entegrasyonu.",
    problem_interest: "D\xFC\u015F\xFCk enerjili kablosuz sens\xF6r a\u011Flar\u0131 ile ormanl\u0131k alanda kesintisiz veri aktar\u0131m\u0131.",
    team_expectation: "Yaz\u0131l\u0131m taraf\u0131nda OpenCV bilen ve saha testlerine kat\u0131labilecek tak\u0131m arkada\u015Flar\u0131.",
    portfolio_summary: "Arduino ve STM32 tabanl\u0131 iki adet \xE7izgi izleyen ve mini quadcopter yapt\u0131."
  },
  {
    real_name: "Kerem Alptekin",
    email: "kerem.alptekin@ornek-okul.edu.tr",
    phone: "0542 303 40 50",
    institution_name: "\xC7aml\u0131k Fen Lisesi",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Tasar\u0131m", "Donan\u0131m"],
    skills: ["SolidWorks", "Fusion 360", "3D Bask\u0131", "Karbon Fiber", "CAD"],
    weekly_hours: 8,
    project_idea: "R\xFCzgara dayan\u0131kl\u0131 mod\xFCler \u0130HA \u015Fasisi ve h\u0131zl\u0131 de\u011Fi\u015Ftirilebilir sens\xF6r yuvas\u0131 tasar\u0131m\u0131.",
    problem_interest: "Afet b\xF6lgelerinde saha ko\u015Fullar\u0131ndan etkilenmeyen hafif mekanik ta\u015F\u0131y\u0131c\u0131lar.",
    team_expectation: "Teknik rapora ve ergonomi testlerine \xF6nem veren disiplinli bir proje ekibi.",
    portfolio_summary: "3B yaz\u0131c\u0131 ile mod\xFCler sens\xF6r kutular\u0131 ve k\xFC\xE7\xFCk robot kol mekanizmalar\u0131 modelledi."
  },
  {
    real_name: "Selin Yurtsever",
    email: "selin.yurtsever@ornek-okul.edu.tr",
    phone: "0555 404 50 60",
    institution_name: "Anadolu Bilim Lisesi",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Sunum", "Ara\u015Ft\u0131rma"],
    skills: ["Teknik Rapor", "Veri Analizi", "Figma", "Sunum Tasar\u0131m\u0131", "Literat\xFCr"],
    weekly_hours: 7,
    project_idea: "Erken yang\u0131n uyar\u0131 sisteminin maliyet-fayda analizi, afet senaryo raporlamas\u0131 ve aray\xFCz sunumu.",
    problem_interest: "\xC7evre g\xFCvenli\u011Fi projelerinin saha uygulanabilirli\u011Fi ve kamu kurumlar\u0131na entegrasyonu.",
    team_expectation: "M\xFChendislik ekibiyle net ileti\u015Fim kuran ve g\xF6rev payla\u015F\u0131m\u0131na uyan \xE7al\u0131\u015Fma ortam\u0131.",
    portfolio_summary: "Okul bilim \u015Fenli\u011Finde \xE7evre temal\u0131 poster ve \xF6n tasar\u0131m raporunu y\xF6netti."
  },
  // Lise - Teknofest (3 more students for second track team)
  {
    real_name: "Emirhan G\xF6kt\xFCrk",
    email: "emirhan.gokturk@ornek-okul.edu.tr",
    phone: "0505 505 60 70",
    institution_name: "\xC7aml\u0131k Fen Lisesi",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Yaz\u0131l\u0131m"],
    skills: ["TypeScript", "React", "FastAPI", "Veri Taban\u0131", "Harita API"],
    weekly_hours: 8,
    project_idea: "Deprem sonras\u0131 toplanma alanlar\u0131nda anl\u0131k yo\u011Funluk ve kaynak takibi yapan \xE7evrimd\u0131\u015F\u0131 \xF6ncelikli web paneli.",
    problem_interest: "Afet an\u0131nda internet kesildi\u011Finde bile yerel a\u011F \xFCzerinden koordinasyon sa\u011Flamak.",
    team_expectation: "Tasar\u0131m ve saha ara\u015Ft\u0131rmas\u0131 taraf\u0131 g\xFC\xE7l\xFC ki\u015Filerle \xE7al\u0131\u015Fan \xFCr\xFCn odakl\u0131 ekip.",
    portfolio_summary: "Okul kul\xFCpleri i\xE7in React tabanl\u0131 etkinlik takip uygulamas\u0131 geli\u015Ftirdi."
  },
  {
    real_name: "Zeynep Nur Akta\u015F",
    email: "zeynep.aktas@ornek-okul.edu.tr",
    phone: "0534 606 70 80",
    institution_name: "Kuzey\u015Fehir B\u0130LSEM",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Tasar\u0131m", "Sunum"],
    skills: ["UI/UX", "Figma", "Eri\u015Filebilirlik", "Kullan\u0131c\u0131 Testi", "Canva"],
    weekly_hours: 6,
    project_idea: "Afet an\u0131nda ya\u015Fl\u0131 ve engelli bireylerin tek dokunu\u015Fla eri\u015Febilece\u011Fi sade acil durum aray\xFCz\xFC.",
    problem_interest: "Y\xFCksek stres alt\u0131nda h\u0131zl\u0131 okunabilen ve eri\u015Filebilir dijital aray\xFCz standartlar\u0131.",
    team_expectation: "Kullan\u0131c\u0131 deneyimine de\u011Fer veren ve d\xFCzenli geri bildirim veren ekip arkada\u015Flar\u0131.",
    portfolio_summary: "\u0130ki farkl\u0131 mobil uygulama i\xE7in Figma wireframe ve t\u0131klanabilir prototip haz\u0131rlad\u0131."
  },
  {
    real_name: "Arda \xD6zbek",
    email: "arda.ozbek@ornek-okul.edu.tr",
    phone: "0544 707 80 90",
    institution_name: "Anadolu Bilim Lisesi",
    grade_band: "Lise",
    track: "Teknofest",
    role_preferences: ["Donan\u0131m", "Ara\u015Ft\u0131rma"],
    skills: ["Raspberry Pi", "Mesh A\u011F", "LoRaWAN", "G\xFCne\u015F Paneli", "Sens\xF6r"],
    weekly_hours: 9,
    project_idea: "Afet b\xF6lgesinde \u015Febeke yokken \xE7al\u0131\u015Fan g\xFCne\u015F enerjili yerel mesh haberle\u015Fme d\xFC\u011F\xFCm\xFC.",
    problem_interest: "Enerji ba\u011F\u0131ms\u0131z acil ileti\u015Fim istasyonlar\u0131 ve kapsama alan\u0131 optimizasyonu.",
    team_expectation: "Yaz\u0131l\u0131m ve aray\xFCz ekibiyle haberle\u015Fme protokol\xFCn\xFC birlikte test edebilmek.",
    portfolio_summary: "Okul laboratuvar\u0131nda g\xFCne\u015F enerjili hava kalitesi \xF6l\xE7\xFCm istasyonu kurdu."
  },
  // Lise - TÜBİTAK (3 students)
  {
    real_name: "\u0130pek Demirta\u015F",
    email: "ipek.demirtas@ornek-okul.edu.tr",
    phone: "0536 808 90 10",
    institution_name: "Sahil Anadolu Lisesi",
    grade_band: "Lise",
    track: "T\xDCB\u0130TAK",
    role_preferences: ["Ara\u015Ft\u0131rma", "Sunum"],
    skills: ["Biyokimya", "\u0130statistik", "Rapor Yaz\u0131m\u0131", "Deney Tasar\u0131m\u0131", "Excel"],
    weekly_hours: 8,
    project_idea: "At\u0131k zeytin karasuyundan \xE7evre dostu biyopolimer film \xFCretimi ve mekanik dayan\u0131m testi.",
    problem_interest: "Tar\u0131msal at\u0131klar\u0131n do\u011Fada \xE7\xF6z\xFCnebilir ambalaj malzemesine d\xF6n\xFC\u015Ft\xFCr\xFClmesi.",
    team_expectation: "Veri g\xF6rselle\u015Ftirme ve deney d\xFCzene\u011Fi kurmada destek verecek merakl\u0131 arkada\u015Flar.",
    portfolio_summary: "B\xF6lge biyoloji yar\u0131\u015Fmas\u0131nda do\u011Fal pigment ekstraksiyonu raporu haz\u0131rlad\u0131."
  },
  {
    real_name: "Kaan Bilgin",
    email: "kaan.bilgin@ornek-okul.edu.tr",
    phone: "0507 909 10 20",
    institution_name: "Sahil Anadolu Lisesi",
    grade_band: "Lise",
    track: "T\xDCB\u0130TAK",
    role_preferences: ["Yaz\u0131l\u0131m", "Ara\u015Ft\u0131rma"],
    skills: ["Python", "Pandas", "Matplotlib", "Makine \xD6\u011Frenmesi", "\u0130statistik"],
    weekly_hours: 7,
    project_idea: "Biyopolimer ve malzeme deney verilerini analiz ederek dayan\u0131m tahmini yapan istatistiksel model.",
    problem_interest: "Laboratuvar deney say\u0131s\u0131n\u0131 azaltan veri bilimi ve regresyon modelleri.",
    team_expectation: "Ara\u015Ft\u0131rma sorusu net, bilimsel y\xF6ntemlere ba\u011Fl\u0131 bir T\xDCB\u0130TAK 2204-A tak\u0131m\u0131.",
    portfolio_summary: "\u0130klim verileri \xFCzerinde Python ile zaman serisi analizi \xE7al\u0131\u015Fmas\u0131 yapt\u0131."
  },
  {
    real_name: "Ece Soylu",
    email: "ece.soylu@ornek-okul.edu.tr",
    phone: "0545 111 22 33",
    institution_name: "Kuzey\u015Fehir B\u0130LSEM",
    grade_band: "Lise",
    track: "T\xDCB\u0130TAK",
    role_preferences: ["Tasar\u0131m", "Sunum"],
    skills: ["Bilimsel Poster", "3D Modelleme", "Video Kurgu", "Infografik"],
    weekly_hours: 6,
    project_idea: "S\xFCrd\xFCr\xFClebilir biyopolimer ambalajlar\u0131n ya\u015Fam d\xF6ng\xFCs\xFCn\xFC anlatan g\xF6rsel deney posteri ve \xFCr\xFCn prototipi.",
    problem_interest: "Bilimsel bulgular\u0131n j\xFCri ve halk i\xE7in anla\u015F\u0131l\u0131r \u015Fekilde g\xF6rselle\u015Ftirilmesi.",
    team_expectation: "Deney takvimine sad\u0131k ve kar\u015F\u0131l\u0131kl\u0131 \xF6\u011Frenmeye a\xE7\u0131k bir proje grubu.",
    portfolio_summary: "Bilim fuar\u0131 i\xE7in \xFC\xE7 boyutlu s\xFCre\xE7 diyagramlar\u0131 ve j\xFCri sunumu haz\u0131rlad\u0131."
  },
  // Ortaokul - BİLSEM (4 students)
  {
    real_name: "Mert Canpolat",
    email: "mert.canpolat@ornek-okul.edu.tr",
    phone: "0531 222 33 44",
    institution_name: "Kuzey\u015Fehir B\u0130LSEM",
    grade_band: "Ortaokul",
    track: "B\u0130LSEM",
    role_preferences: ["Donan\u0131m", "Yaz\u0131l\u0131m"],
    skills: ["Scratch", "mBlock", "Arduino", "Nem Sens\xF6r\xFC", "LED"],
    weekly_hours: 5,
    project_idea: "Okul bah\xE7esindeki \xE7i\xE7ekleri toprak nemine g\xF6re otomatik sulayan g\xFCne\u015F enerjili ak\u0131ll\u0131 saks\u0131.",
    problem_interest: "G\xFCnl\xFCk hayatta su israf\u0131n\u0131 \xF6nlemek ve bitkilerin sa\u011Fl\u0131kl\u0131 b\xFCy\xFCmesini izlemek.",
    team_expectation: "El becerisi g\xFC\xE7l\xFC ve beraber maket yapmay\u0131 seven arkada\u015Flarla \xE7al\u0131\u015Fmak.",
    portfolio_summary: "B\u0130LSEM at\xF6lyesinde ultrasonik sens\xF6rl\xFC engel alg\u0131layan mini ara\xE7 yapt\u0131."
  },
  {
    real_name: "Elif Naz Korkmaz",
    email: "elif.korkmaz@ornek-okul.edu.tr",
    phone: "0541 333 44 55",
    institution_name: "Y\u0131ld\u0131z Ortaokulu",
    grade_band: "Ortaokul",
    track: "B\u0130LSEM",
    role_preferences: ["Tasar\u0131m"],
    skills: ["Tinkercad", "Maket Tasar\u0131m\u0131", "3D Bask\u0131", "\xC7izim", "Geri D\xF6n\xFC\u015F\xFCm"],
    weekly_hours: 5,
    project_idea: "Ak\u0131ll\u0131 sulama sistemi i\xE7in ya\u011Fmur suyunu toplayan geri d\xF6n\xFC\u015Ft\xFCr\xFClm\xFC\u015F malzemeli mod\xFCler saks\u0131 g\xF6vdesi.",
    problem_interest: "\xC7evre dostu tasar\u0131mlar ve \u015Fehir balkonlar\u0131nda yer tasarrufu sa\u011Flayan tar\u0131m.",
    team_expectation: "Herkesin fikrinin dinlendi\u011Fi, e\u011Flenceli ama planl\u0131 \xE7al\u0131\u015Fan bir ekip.",
    portfolio_summary: "Tinkercad ile g\xFCne\u015F evi ve su tasarrufu modeli \xE7izdi."
  },
  {
    real_name: "\xD6mer Faruk Tekin",
    email: "omer.tekin@ornek-okul.edu.tr",
    phone: "0552 444 55 66",
    institution_name: "Kuzey\u015Fehir B\u0130LSEM",
    grade_band: "Ortaokul",
    track: "B\u0130LSEM",
    role_preferences: ["Ara\u015Ft\u0131rma", "Sunum"],
    skills: ["G\xF6zlem Kayd\u0131", "Anket", "Sunum", "Bitki Bak\u0131m\u0131", "Tablo"],
    weekly_hours: 4,
    project_idea: "Farkl\u0131 toprak t\xFCrlerinde ak\u0131ll\u0131 sulama ile klasik sulama aras\u0131ndaki su tasarrufu kar\u015F\u0131la\u015Ft\u0131rmas\u0131.",
    problem_interest: "Su kaynaklar\u0131n\u0131n korunmas\u0131 ve \xF6\u011Frencilere y\xF6nelik \xE7evre bilinci olu\u015Fturmak.",
    team_expectation: "Not tutmaya, deney \xF6l\xE7\xFCmlerine ve sunum provas\u0131na zaman ay\u0131rabilen ekip.",
    portfolio_summary: "S\u0131n\u0131f i\xE7i geri d\xF6n\xFC\u015F\xFCm fark\u0131ndal\u0131k \xE7al\u0131\u015Fmas\u0131n\u0131n anketini ve grafi\u011Fini haz\u0131rlad\u0131."
  },
  {
    real_name: "Asya G\xFCler",
    email: "asya.guler@ornek-okul.edu.tr",
    phone: "0539 555 66 77",
    institution_name: "Y\u0131ld\u0131z Ortaokulu",
    grade_band: "Ortaokul",
    track: "B\u0130LSEM",
    role_preferences: ["Yaz\u0131l\u0131m", "Tasar\u0131m"],
    skills: ["Python", "Micro:bit", "Blok Kodlama", "Aray\xFCz", "Poster"],
    weekly_hours: 5,
    project_idea: "Micro:bit sens\xF6rlerinden gelen s\u0131cakl\u0131k ve nem de\u011Ferlerini basit ekran grafi\u011Finde g\xF6steren okul takip arac\u0131.",
    problem_interest: "\xC7evresel \xF6l\xE7\xFCmleri s\u0131n\u0131f panosunda anla\u015F\u0131l\u0131r \u015Fekilde sergilemek.",
    team_expectation: "Donan\u0131m ba\u011Flant\u0131s\u0131nda yard\u0131mc\u0131 olacak ve birlikte test yapacak tak\u0131m arkada\u015Flar\u0131.",
    portfolio_summary: "Micro:bit ile ad\u0131m sayar ve basit oda s\u0131cakl\u0131\u011F\u0131 uyar\u0131s\u0131 kodlad\u0131."
  }
];
function buildSeedStore() {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const usedAnon = /* @__PURE__ */ new Set();
  const institutionCodes = {};
  let nextInstChar = 65;
  const getInstitutionCode = (name) => {
    const key = name.trim();
    if (!institutionCodes[key]) {
      const letter = nextInstChar <= 90 ? String.fromCharCode(nextInstChar++) : `${nextInstChar++ - 64}`;
      institutionCodes[key] = `Kurum_${letter}`;
    }
    return institutionCodes[key];
  };
  const students = FICTIONAL_STUDENTS.map((item, idx) => {
    const anonId = generateAnonId(usedAnon);
    const rawFields = {
      project_idea: item.project_idea,
      problem_interest: item.problem_interest,
      team_expectation: item.team_expectation,
      portfolio_summary: item.portfolio_summary
    };
    const { scrubbed, warnings } = scrubVectorFields(rawFields, {
      realName: item.real_name,
      institutionName: item.institution_name
    });
    return {
      id: `stu_seed_${idx + 1}`,
      is_demo: true,
      created_at: now,
      updated_at: now,
      private_vault: {
        real_name: item.real_name,
        email: item.email,
        phone: item.phone,
        institution_name: item.institution_name,
        kvkk_consent_at: now
      },
      filter_payload: {
        anon_id: anonId,
        role_preferences: item.role_preferences,
        skills: normalizeSkills(item.skills),
        grade_band: item.grade_band,
        track: item.track,
        institution_code: getInstitutionCode(item.institution_name),
        weekly_hours: item.weekly_hours
      },
      vector_text_fields: scrubbed,
      raw_vector_text_fields: rawFields,
      pii_warnings: warnings,
      vector_ready: true
    };
  });
  const reg1Text = `Teknofest ve B\u0130LSEM Proje Tak\u0131m\u0131 Olu\u015Fturma \u0130lkeleri (\u015Eablon \xD6zet): Tak\u0131mlar genellikle ayn\u0131 e\u011Fitim kademesindeki (Ortaokul veya Lise) \xF6\u011Frencilerden olu\u015Fur ve bir dan\u0131\u015Fman \xF6\u011Fretmen rehberli\u011Finde y\xFCr\xFCt\xFCl\xFCr. \u0130deal tak\u0131m b\xFCy\xFCkl\xFC\u011F\xFC yar\u0131\u015Fma kategorisine g\xF6re de\u011Fi\u015Fmekle birlikte ba\u015Flang\u0131\xE7 e\u015Fle\u015Ftirmesinde 2 ila 4 ki\u015Filik \xE7ekirdek ekipler tercih edilir.

Tamamlay\u0131c\u0131 G\xF6rev Da\u011F\u0131l\u0131m\u0131: Ba\u015Far\u0131l\u0131 bir teknoloji veya ara\u015Ft\u0131rma ekibinde yaln\u0131zca ayn\u0131 alana odaklanan \xF6\u011Frenciler yerine yaz\u0131l\u0131m, donan\u0131m/mekanik, tasar\u0131m/aray\xFCz, bilimsel ara\u015Ft\u0131rma ve raporlama/sunum rollerinin dengeli da\u011F\u0131l\u0131m\u0131 g\xF6zetilir. Her \xF6\u011Frencinin haftal\u0131k ay\u0131rabilece\u011Fi s\xFCre birbiriyle uyumlu olmal\u0131d\u0131r.

Proje \xD6zg\xFCnl\xFC\u011F\xFC ve Raporlama: \xD6n tasar\u0131m raporu, problem tan\u0131m\u0131, y\xF6ntem, yerli/s\xFCrd\xFCr\xFClebilir \xE7\xF6z\xFCm \xF6nerisi ve test plan\u0131 b\xF6l\xFCmlerini i\xE7erir. Ger\xE7ekle\u015Ftirilecek saha veya laboratuvar testlerinin zaman plan\u0131 tak\u0131m \xFCyelerinin rol da\u011F\u0131l\u0131m\u0131yla a\xE7\u0131k\xE7a e\u015Fle\u015Ftirilmelidir.`;
  const reg2Text = `T\xDCB\u0130TAK 2204-A ve B\u0130LSEM Ara\u015Ft\u0131rma Projeleri De\u011Ferlendirme \xD6zeti (\u015Eablon): Ara\u015Ft\u0131rma projelerinde temel odak bilimsel y\xF6ntemin do\u011Fru uygulanmas\u0131, net bir ara\u015Ft\u0131rma sorusu kurulmas\u0131 ve \xF6l\xE7\xFClebilir verilerle hipotezin s\u0131nanmas\u0131d\u0131r. Tak\u0131mlar aras\u0131 i\u015F b\xF6l\xFCm\xFCnde literat\xFCr taramas\u0131, deney d\xFCzene\u011Fi kurulumu, istatistiksel veri analizi ve bilimsel poster/sunum haz\u0131rl\u0131\u011F\u0131 ayr\u0131 sorumluluklar olarak da\u011F\u0131t\u0131l\u0131r.

Etik ve KVKK Uyumu: Proje formlar\u0131nda, anketlerde ve d\u0131\u015F yapay zeka destekli analiz s\xFCre\xE7lerinde \xF6\u011Frencilerin ger\xE7ek ad-soyad, telefon, e-posta, okul ad\u0131 veya kimlik numaras\u0131 gibi ki\u015Fisel verileri a\xE7\u0131k bi\xE7imde payla\u015F\u0131lmamal\u0131d\u0131r. Anonim aday kodlar\u0131 kullan\u0131lmal\u0131 ve dan\u0131\u015Fman onay\u0131 al\u0131nmal\u0131d\u0131r.`;
  const regulations = [
    {
      id: "reg_template_1",
      title: "Teknofest & B\u0130LSEM Tak\u0131m Kurulum Rehberi (\u015Eablon)",
      track: "Teknofest",
      source_file_name: "teknofest-bilsem-sablon.txt",
      is_template: true,
      created_at: now,
      char_count: reg1Text.length,
      chunks: chunkRegulationText("reg_template_1", reg1Text, 300, 750)
    },
    {
      id: "reg_template_2",
      title: "T\xDCB\u0130TAK & B\u0130LSEM Ara\u015Ft\u0131rma ve KVKK \xD6zeti (\u015Eablon)",
      track: "T\xDCB\u0130TAK",
      source_file_name: "tubitak-kvkk-sablon.txt",
      is_template: true,
      created_at: now,
      char_count: reg2Text.length,
      chunks: chunkRegulationText("reg_template_2", reg2Text, 300, 750)
    }
  ];
  return {
    version: 1,
    students,
    imported_files: [],
    regulations,
    rules: { ...DEFAULT_RULES },
    teams: [],
    unmatched_student_ids: [],
    jobs: [],
    institution_codes: institutionCodes
  };
}

// server/store.ts
var PROJECT_ROOT = path2.resolve(process.cwd());
var DATA_DIR = path2.join(PROJECT_ROOT, "data");
var STORE_PATH = path2.join(DATA_DIR, "store.json");
var LOCAL_CONFIG_PATH = path2.join(PROJECT_ROOT, ".local-config.json");
function ensureInsideRoot(targetPath, baseDir) {
  const resolved = path2.resolve(targetPath);
  const resolvedBase = path2.resolve(baseDir);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path2.sep)) {
    throw new Error("Ge\xE7ersiz dosya yolu.");
  }
  return resolved;
}
function atomicWriteJson(filePath, data) {
  const safePath = ensureInsideRoot(filePath, PROJECT_ROOT);
  const dir = path2.dirname(safePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${safePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpPath, safePath);
}
var cachedStore = null;
function getStore() {
  if (cachedStore) return cachedStore;
  ensureInsideRoot(STORE_PATH, DATA_DIR);
  if (!fs.existsSync(STORE_PATH)) {
    const seeded = buildSeedStore();
    atomicWriteJson(STORE_PATH, seeded);
    cachedStore = seeded;
    return cachedStore;
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    cachedStore = {
      version: parsed.version || 1,
      students: Array.isArray(parsed.students) ? parsed.students : [],
      imported_files: Array.isArray(parsed.imported_files) ? parsed.imported_files : [],
      regulations: Array.isArray(parsed.regulations) ? parsed.regulations : [],
      rules: { ...DEFAULT_RULES, ...parsed.rules || {} },
      teams: Array.isArray(parsed.teams) ? parsed.teams : [],
      unmatched_student_ids: Array.isArray(parsed.unmatched_student_ids) ? parsed.unmatched_student_ids : [],
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      institution_codes: parsed.institution_codes || {}
    };
    return cachedStore;
  } catch {
    const backupPath = `${STORE_PATH}.corrupt.${Date.now()}.bak`;
    try {
      fs.copyFileSync(STORE_PATH, backupPath);
    } catch {
    }
    const seeded = buildSeedStore();
    atomicWriteJson(STORE_PATH, seeded);
    cachedStore = seeded;
    return cachedStore;
  }
}
function saveStore(store) {
  cachedStore = store;
  atomicWriteJson(STORE_PATH, store);
}
function getOrAssignInstitutionCode(store, institutionName) {
  const key = (institutionName || "").replace(/\s+/g, " ").trim();
  if (!key) return "Kurum_Belirsiz";
  if (store.institution_codes[key]) return store.institution_codes[key];
  const existingCount = Object.keys(store.institution_codes).length;
  const code = existingCount < 26 ? `Kurum_${String.fromCharCode(65 + existingCount)}` : `Kurum_${existingCount + 1}`;
  store.institution_codes[key] = code;
  return code;
}
function readLocalStrataConfig() {
  ensureInsideRoot(LOCAL_CONFIG_PATH, PROJECT_ROOT);
  if (!fs.existsSync(LOCAL_CONFIG_PATH)) return null;
  try {
    const raw = fs.readFileSync(LOCAL_CONFIG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed.baseUrl) return null;
    return {
      enabled: Boolean(parsed.enabled),
      baseUrl: String(parsed.baseUrl).trim(),
      model: String(parsed.model || "").trim(),
      apiKey: String(parsed.apiKey || "").trim(),
      sendUnmasked: Boolean(parsed.sendUnmasked),
      updatedAt: parsed.updatedAt || (/* @__PURE__ */ new Date()).toISOString()
    };
  } catch {
    return null;
  }
}
function writeLocalStrataConfig(config) {
  atomicWriteJson(LOCAL_CONFIG_PATH, config);
}
function clearLocalStrataConfig() {
  ensureInsideRoot(LOCAL_CONFIG_PATH, PROJECT_ROOT);
  if (fs.existsSync(LOCAL_CONFIG_PATH)) {
    fs.unlinkSync(LOCAL_CONFIG_PATH);
  }
}

// server/llmAdapter.ts
function formatStrataFetchError(err, baseUrl, timeoutSeconds) {
  if (err instanceof Error && err.name === "AbortError") {
    return `Strata yan\u0131t\u0131 zaman a\u015F\u0131m\u0131na u\u011Frad\u0131 (${timeoutSeconds} sn). Tek thread \xE7al\u0131\u015Fan b\xFCy\xFCk modellerde yan\u0131t uzun s\xFCrebilir; parti boyutunu k\xFC\xE7\xFClt\xFCp (\xF6r. 6\u201310) tekrar deneyin.`;
  }
  const message = err instanceof Error ? err.message : "A\u011F hatas\u0131";
  const cause = err?.cause;
  const code = cause?.code || "";
  const causeMsg = cause?.message && cause.message !== message ? ` \u2014 ${cause.message}` : "";
  const detail = code ? `${message} [${code}${causeMsg}]` : `${message}${causeMsg}`;
  let hint = "Tailscale ba\u011Flant\u0131s\u0131n\u0131n ve protokol\xFCn (http:// veya https://) do\u011Fru oldu\u011Fundan emin olun.";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || detail.includes("ENOTFOUND")) {
    hint = "MagicDNS ad\u0131 \xE7\xF6z\xFCmlenemedi; Tailscale istemcisinin a\xE7\u0131k ve MagicDNS\u2019in etkin oldu\u011Fundan emin olun.";
  } else if (code === "ECONNREFUSED") {
    hint = "Ba\u011Flant\u0131 reddedildi; Strata sunucusunun \xE7al\u0131\u015Ft\u0131\u011F\u0131n\u0131 ve port numaras\u0131n\u0131n a\xE7\u0131k oldu\u011Funu kontrol edin.";
  } else if (code === "ERR_SSL_WRONG_VERSION_NUMBER" || code === "ERR_SSL_PACKET_LENGTH_TOO_LONG" || code === "EPROTO") {
    hint = "Protokol uyu\u015Fmazl\u0131\u011F\u0131 tespit edildi; adresi http:// yerine https:// veya https:// yerine http:// olarak deneyin.";
  } else if (code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || code === "CERT_HAS_EXPIRED") {
    hint = "TLS sertifikas\u0131 do\u011Frulanamad\u0131; ge\xE7erli bir Tailscale HTTPS sertifikas\u0131 veya http:// kullan\u0131n.";
  } else if (code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT") {
    hint = "Sunucu yan\u0131t ba\u015Fl\u0131\u011F\u0131n\u0131 zaman\u0131nda g\xF6ndermedi (uzun \xFCretim); parti boyutunu k\xFC\xE7\xFCltmeyi deneyin.";
  } else if (code === "UND_ERR_CONNECT_TIMEOUT" || code === "ETIMEDOUT") {
    hint = "Sunucuya eri\u015Fim zaman a\u015F\u0131m\u0131na u\u011Frad\u0131; Tailscale ba\u011Flant\u0131s\u0131n\u0131 ve g\xFCvenlik duvar\u0131n\u0131 kontrol edin.";
  } else if (code === "ECONNRESET" || code === "UND_ERR_SOCKET") {
    hint = "Ba\u011Flant\u0131 yan\u0131t beklenirken kapand\u0131; sunucu g\xFCnl\xFCklerini kontrol edin veya parti boyutunu k\xFC\xE7\xFClt\xFCn.";
  }
  return `Strata sunucusuna ula\u015F\u0131lamad\u0131 (${baseUrl}): ${detail}. ${hint}`;
}
function maskUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    const isIpv4 = /^(\d{1,3}\.){3}\d{1,3}$/.test(u.hostname);
    let maskedHost = u.hostname;
    if (isIpv4) {
      const octets = u.hostname.split(".");
      maskedHost = `${octets[0]}.${octets[1]}.x.x`;
    } else if (u.hostname.endsWith(".ts.net")) {
      const parts = u.hostname.split(".");
      maskedHost = parts.length >= 4 ? `${parts[0]}.\u2022\u2022\u2022\u2022.${parts.slice(-2).join(".")}` : u.hostname;
    }
    return `${u.protocol}//${maskedHost}${u.port ? `:${u.port}` : ""}${u.pathname}`;
  } catch {
    return "Ge\xE7ersiz URL";
  }
}
function validateStrataBaseUrl(rawUrl) {
  let trimmed = (rawUrl || "").trim().replace(/\/+$/, "");
  if (!trimmed) {
    throw new Error(
      "Strata sunucu adresi bo\u015F b\u0131rak\u0131lamaz (\xF6r. https://sunucu.tail12345.ts.net/v1 veya http://sunucu.tail12345.ts.net:8080/v1)."
    );
  }
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    trimmed = `http://${trimmed}`;
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(
      "Ge\xE7ersiz adres format\u0131. \xD6rnek: https://sunucu.tail12345.ts.net/v1 veya http://sunucu.tail12345.ts.net:8080/v1"
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Yaln\u0131zca http:// veya https:// adresleri desteklenir.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL i\xE7inde kullan\u0131c\u0131 ad\u0131 veya \u015Fifre bulundurmay\u0131n; API anahtar\u0131n\u0131 ayr\u0131 alana girin.");
  }
  if (parsed.hostname === "169.254.169.254" || parsed.hostname === "metadata.google.internal") {
    throw new Error("Bu adres g\xFCvenlik nedeniyle kullan\u0131lamaz.");
  }
  if (!parsed.pathname || parsed.pathname === "/") {
    parsed.pathname = "/v1";
  }
  return parsed.toString().replace(/\/+$/, "");
}
function getActiveProvider() {
  const local = readLocalStrataConfig();
  if (local && local.enabled && local.baseUrl && local.apiKey) {
    return {
      mode: "strata",
      providerLabel: "Strata Ba\u011Fl\u0131 (Yerel)",
      model: local.model || "Otomatik Model",
      maskedStrataUrl: maskUrl(local.baseUrl),
      strataEnabled: true,
      sendUnmasked: Boolean(local.sendUnmasked)
    };
  }
  if (local && local.enabled && (!local.baseUrl || !local.apiKey)) {
    return {
      mode: "unconfigured",
      providerLabel: "Strata Bekleniyor",
      model: null,
      maskedStrataUrl: local.baseUrl ? maskUrl(local.baseUrl) : null,
      strataEnabled: true,
      sendUnmasked: false
    };
  }
  if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 5) {
    return {
      mode: "gemini",
      providerLabel: "AI Studio \xD6nizleme (Gemini)",
      model: "gemini-helium",
      maskedStrataUrl: null,
      strataEnabled: false,
      sendUnmasked: false
    };
  }
  return {
    mode: "unconfigured",
    providerLabel: "Strata Bekleniyor",
    model: null,
    maskedStrataUrl: null,
    strataEnabled: false,
    sendUnmasked: false
  };
}
async function testStrataConnection(baseUrlInput, apiKeyInput) {
  const baseUrl = validateStrataBaseUrl(baseUrlInput);
  const apiKey = (apiKeyInput || "").trim();
  if (!apiKey) {
    throw new Error("Strata API anahtar\u0131 bo\u015F b\u0131rak\u0131lamaz (\xF6r. sk-strata-...).");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12e3);
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json"
      },
      signal: controller.signal
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Strata kimlik do\u011Frulama hatas\u0131 (HTTP ${res.status}): API anahtar\u0131 yanl\u0131\u015F, eksik veya maskelenmi\u015F (${maskApiKey(apiKey)}).`
      );
    }
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      throw new Error(
        `Strata /models iste\u011Fi ba\u015Far\u0131s\u0131z (HTTP ${res.status})${bodyText ? `: ${bodyText.slice(0, 180)}` : ""}`
      );
    }
    const data = await res.json();
    const models = Array.isArray(data?.data) ? data.data.map((m) => String(m?.id || "").trim()).filter(Boolean) : [];
    if (models.length === 0) {
      throw new Error("Strata sunucusu yan\u0131t verdi ancak y\xFCkl\xFC model listesi bo\u015F d\xF6nd\xFC.");
    }
    return {
      ok: true,
      baseUrl,
      models,
      detectedModel: models[0],
      maskedKey: maskApiKey(apiKey)
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Strata")) {
      throw err;
    }
    throw new Error(formatStrataFetchError(err, baseUrl, 12));
  } finally {
    clearTimeout(timeout);
  }
}
async function callLLMForMatching(params) {
  const local = readLocalStrataConfig();
  if (local && local.enabled) {
    if (!local.baseUrl || !local.apiKey) {
      throw new Error(
        "Strata modu etkin ancak ba\u011Flant\u0131 adresi veya API anahtar\u0131 eksik. KVKK g\xFCvenli\u011Fi nedeniyle Gemini yede\u011Fine ge\xE7ilmedi."
      );
    }
    const baseUrl = validateStrataBaseUrl(local.baseUrl);
    const model = local.model || "default";
    const timeoutMs = 3e5;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${local.apiKey}`
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: "system", content: params.systemPrompt },
            { role: "user", content: params.userPrompt }
          ]
        }),
        signal: controller.signal
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          `Strata HTTP ${res.status}: API anahtar\u0131 reddedildi. Ba\u011Flant\u0131 Ayarlar\u0131'ndan anahtar\u0131 kontrol edin.`
        );
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Strata HTTP ${res.status}: ${body.slice(0, 260)}`);
      }
      const data = await res.json();
      const rawText2 = data?.choices?.[0]?.message?.content?.trim() || "";
      if (!rawText2) {
        throw new Error("Strata bo\u015F yan\u0131t d\xF6nd\xFCrd\xFC.");
      }
      return { rawText: rawText2, provider: "strata", model };
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Strata")) {
        throw new Error(`${err.message} (Bulut yede\u011Fine ge\xE7ilmedi.)`);
      }
      throw new Error(
        `${formatStrataFetchError(err, baseUrl, Math.round(timeoutMs / 1e3))} (Bulut yede\u011Fine ge\xE7ilmedi.)`
      );
    } finally {
      clearTimeout(timeout);
    }
  }
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    throw new Error(
      "Aktif yapay zeka sa\u011Flay\u0131c\u0131s\u0131 bulunamad\u0131. Mac \xFCzerinde Ba\u011Flant\u0131 Ayarlar\u0131\u2019ndan Strata sunucusunu yap\u0131land\u0131r\u0131n veya AI Studio\u2019da GEMINI_API_KEY tan\u0131mlay\u0131n."
    );
  }
  const ai = new GoogleGenAI({
    apiKey: geminiKey,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    system_instruction: params.systemPrompt,
    input: params.userPrompt,
    store: false,
    generation_config: {
      thinking_level: "low"
    },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema: {
        type: "object",
        properties: {
          teams: {
            type: "array",
            items: {
              type: "object",
              properties: {
                team_name: { type: "string" },
                member_ids: {
                  type: "array",
                  items: { type: "string" }
                },
                shared_vision_score: { type: "number" },
                roles: {
                  type: "object",
                  additionalProperties: { type: "string" }
                },
                rationale: { type: "string" }
              },
              required: ["team_name", "member_ids", "shared_vision_score", "roles", "rationale"]
            }
          },
          unmatched_ids: {
            type: "array",
            items: { type: "string" }
          }
        },
        required: ["teams", "unmatched_ids"]
      }
    }
  });
  const rawText = interaction.output_text?.trim() || "";
  if (!rawText) {
    throw new Error("Gemini bo\u015F yan\u0131t d\xF6nd\xFCrd\xFC.");
  }
  return { rawText, provider: "gemini", model: "gemini-helium" };
}

// server/matchingLogic.ts
function buildMatchingBatches(students, rules) {
  const maxBatch = Math.max(4, Math.min(25, Math.floor(rules.batch_size || 18)));
  const poolMap = /* @__PURE__ */ new Map();
  for (const s of students) {
    const parts = [];
    if (rules.same_grade_band) parts.push(s.filter_payload.grade_band);
    if (rules.match_track) parts.push(s.filter_payload.track);
    if (rules.same_institution) parts.push(s.filter_payload.institution_code);
    const label = parts.length > 0 ? parts.join(" \xB7 ") : "Genel Havuz";
    const existing = poolMap.get(label);
    if (existing) {
      existing.students.push(s);
    } else {
      poolMap.set(label, {
        label,
        grade_band: rules.same_grade_band ? s.filter_payload.grade_band : void 0,
        track: rules.match_track ? s.filter_payload.track : void 0,
        institution_code: rules.same_institution ? s.filter_payload.institution_code : void 0,
        students: [s]
      });
    }
  }
  const batches = [];
  for (const pool of poolMap.values()) {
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
          students: pool.students.slice(i, i + chunkSize)
        });
      }
    }
  }
  return batches;
}
function stripMarkdownJsonFences(rawText) {
  let text = (rawText || "").trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    text = fenceMatch[1].trim();
  }
  const firstBrace = text.indexOf("{");
  const lastBrace = text.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return text.slice(firstBrace, lastBrace + 1);
  }
  return text;
}
function validateMatchingOutput(rawText, allowedAnonIds, rules) {
  const errors = [];
  const allowedSet = new Set(allowedAnonIds);
  const cleaned = stripMarkdownJsonFences(rawText);
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      valid: false,
      errors: [`Ge\xE7ersiz JSON format\u0131: ${err instanceof Error ? err.message : "ayr\u0131\u015Ft\u0131rma hatas\u0131"}`],
      teams: [],
      unmatched_ids: [...allowedAnonIds]
    };
  }
  if (!parsed || typeof parsed !== "object") {
    return {
      valid: false,
      errors: ["Model yan\u0131t\u0131 bir JSON nesnesi olmal\u0131d\u0131r."],
      teams: [],
      unmatched_ids: [...allowedAnonIds]
    };
  }
  const obj = parsed;
  const rawTeams = Array.isArray(obj.teams) ? obj.teams : [];
  const usedIds = /* @__PURE__ */ new Set();
  const validTeams = [];
  for (let i = 0; i < rawTeams.length; i++) {
    const t = rawTeams[i];
    if (!t || typeof t !== "object") {
      errors.push(`Tak\u0131m #${i + 1} ge\xE7ersiz nesne.`);
      continue;
    }
    const memberIdsRaw = Array.isArray(t.member_ids) ? t.member_ids : [];
    const memberIds = memberIdsRaw.map((id) => String(id || "").trim()).filter(Boolean);
    if (memberIds.length < rules.min_team_size || memberIds.length > rules.max_team_size) {
      errors.push(
        `Tak\u0131m #${i + 1} \xFCye say\u0131s\u0131 (${memberIds.length}) izin verilen aral\u0131k d\u0131\u015F\u0131nda (${rules.min_team_size}\u2013${rules.max_team_size}).`
      );
      continue;
    }
    let hasInvalidMember = false;
    const localSeen = /* @__PURE__ */ new Set();
    for (const id of memberIds) {
      if (!allowedSet.has(id)) {
        errors.push(`Tak\u0131m #${i + 1} i\xE7inde bilinmeyen aday kodu: ${id}`);
        hasInvalidMember = true;
      } else if (localSeen.has(id) || usedIds.has(id)) {
        errors.push(`Aday kodu birden fazla kez atand\u0131: ${id}`);
        hasInvalidMember = true;
      }
      localSeen.add(id);
    }
    if (hasInvalidMember) continue;
    for (const id of memberIds) usedIds.add(id);
    const rawScore = Number(t.shared_vision_score);
    const normalizedScore = Number.isFinite(rawScore) ? Math.round(Math.max(0, Math.min(100, rawScore <= 1 ? rawScore * 100 : rawScore))) : 75;
    const rolesObj = {};
    if (t.roles && typeof t.roles === "object" && !Array.isArray(t.roles)) {
      for (const [k, v] of Object.entries(t.roles)) {
        if (memberIds.includes(k)) {
          rolesObj[k] = String(v || "\xDCye").trim() || "\xDCye";
        }
      }
    }
    for (const id of memberIds) {
      if (!rolesObj[id]) rolesObj[id] = "Ara\u015Ft\u0131rma";
    }
    validTeams.push({
      team_name: String(t.team_name || `Proje Ekibi ${validTeams.length + 1}`).trim(),
      member_ids: memberIds,
      shared_vision_score: normalizedScore,
      roles: rolesObj,
      rationale: String(t.rationale || "Ortak problem oda\u011F\u0131 ve tamamlay\u0131c\u0131 rol da\u011F\u0131l\u0131m\u0131.").trim()
    });
  }
  const unmatched = allowedAnonIds.filter((id) => !usedIds.has(id));
  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      teams: validTeams,
      unmatched_ids: unmatched
    };
  }
  return {
    valid: true,
    errors: [],
    teams: validTeams,
    unmatched_ids: unmatched
  };
}
function escapeCsvCell(value) {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\n\r;]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function buildUtf8BomCsv(headers, rows) {
  const headerLine = headers.map(escapeCsvCell).join(",");
  const dataLines = rows.map((row) => row.map(escapeCsvCell).join(","));
  return "\uFEFF" + [headerLine, ...dataLines].join("\r\n");
}

// server/matchingQueue.ts
import crypto2 from "node:crypto";
var queue = [];
var activeJobId = null;
var processing = false;
function getQueueStatus() {
  return {
    activeJobId,
    queuedCount: queue.length,
    concurrency: 1
  };
}
function buildBatchCandidatePayload(students, batchAnonMap, sendUnmasked) {
  return students.map((s) => {
    const anonId = batchAnonMap.get(s.id) || s.filter_payload.anon_id;
    if (sendUnmasked) {
      const raw = s.raw_vector_text_fields || s.vector_text_fields;
      return {
        anon_id: anonId,
        real_name: s.private_vault.real_name,
        institution_name: s.private_vault.institution_name,
        ...s.private_vault.email ? { email: s.private_vault.email } : {},
        ...s.private_vault.phone ? { phone: s.private_vault.phone } : {},
        role_preferences: s.filter_payload.role_preferences,
        skills: s.filter_payload.skills,
        grade_band: s.filter_payload.grade_band,
        track: s.filter_payload.track,
        institution_code: s.filter_payload.institution_code,
        weekly_hours: s.filter_payload.weekly_hours,
        project_idea: raw.project_idea,
        problem_interest: raw.problem_interest,
        team_expectation: raw.team_expectation,
        portfolio_summary: raw.portfolio_summary
      };
    }
    const { scrubbed } = scrubVectorFields(s.vector_text_fields, {
      realName: s.private_vault.real_name,
      institutionName: s.private_vault.institution_name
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
      portfolio_summary: scrubbed.portfolio_summary
    };
  });
}
function buildPrompts(params) {
  const privacyLine = params.unmasked ? "Yerel sunucu modundas\u0131n; \xF6\u011Frenci ad soyad ve kurum bilgileri a\xE7\u0131k verilmi\u015Ftir. Ancak JSON i\xE7indeki member_ids ve roles anahtarlar\u0131nda her \xF6\u011Frencinin benzersiz CAND_xxxx anon_id kodunu kullan." : "Sana yaln\u0131zca anonim CAND_xxxx aday kodlar\u0131 verilir. Ger\xE7ek isim isteme veya uydurma.";
  const systemPrompt = `Sen bir B\u0130LSEM, Teknofest ve T\xDCB\u0130TAK \xF6\u011Frenci proje tak\u0131m\u0131 e\u015Fle\u015Ftirme uzman\u0131s\u0131n.
Yaln\u0131zca ge\xE7erli tek bir JSON nesnesi d\xF6nd\xFCr; a\xE7\u0131klama veya markdown metni ekleme.
${privacyLine}
Her aday en fazla B\u0130R tak\u0131ma atanabilir. Tak\u0131m \xFCye say\u0131lar\u0131 [${params.rules.min_team_size}, ${params.rules.max_team_size}] aral\u0131\u011F\u0131nda olmal\u0131d\u0131r.
D\xF6nd\xFCr\xFClecek JSON \u015Femas\u0131:
{
  "teams": [
    {
      "team_name": "K\u0131sa T\xFCrk\xE7e yarat\u0131c\u0131 proje temas\u0131",
      "member_ids": ["CAND_XXXX", "CAND_YYYY"],
      "shared_vision_score": 88,
      "roles": { "CAND_XXXX": "Yaz\u0131l\u0131m", "CAND_YYYY": "Donan\u0131m" },
      "rationale": "Tamamlay\u0131c\u0131 roller ve ortak problem oda\u011F\u0131 hakk\u0131nda 1-2 c\xFCmlelik T\xFCrk\xE7e gerek\xE7e."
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
      advisor_required: params.rules.advisor_required
    },
    regulations_context: params.ragChunks.map((c) => ({
      title: c.title,
      excerpt: c.text.slice(0, 500),
      relevance: c.score
    })),
    local_tfidf_similarity_hints: params.similarityHints.slice(0, 12),
    candidates: params.candidates,
    ...params.retryErrors && params.retryErrors.length > 0 ? { validation_feedback_to_fix: params.retryErrors } : {}
  };
  return {
    systemPrompt,
    userPrompt: JSON.stringify(requestObj, null, 2),
    sanitizedRequestJson: JSON.stringify(requestObj, null, 2)
  };
}
function previewMatchingBatches() {
  const store = getStore();
  const provider = getActiveProvider();
  const sendUnmasked = provider.mode === "strata" && Boolean(provider.sendUnmasked);
  const batches = buildMatchingBatches(store.students, store.rules);
  const usedAnon = /* @__PURE__ */ new Set();
  return batches.map((b, idx) => {
    const anonMap = /* @__PURE__ */ new Map();
    for (const s of b.students) {
      anonMap.set(s.id, generateAnonId(usedAnon));
    }
    const candidates = buildBatchCandidatePayload(b.students, anonMap, sendUnmasked);
    const queryText = b.students.map((s) => buildStudentVectorText(s)).join(" ");
    const rag = retrieveRelevantChunks(queryText, store.regulations, b.track, 4);
    const hints = computeBatchSimilaritySummary(b.students, anonMap);
    const { sanitizedRequestJson } = buildPrompts({
      poolLabel: b.label,
      candidates,
      similarityHints: hints,
      ragChunks: rag,
      rules: store.rules,
      unmasked: sendUnmasked
    });
    return {
      batch_index: idx + 1,
      pool_label: b.label,
      student_count: b.students.length,
      grade_band: b.grade_band || "Kar\u0131\u015F\u0131k",
      track: b.track || "Kar\u0131\u015F\u0131k",
      anon_ids: Array.from(anonMap.values()),
      rag_titles: rag.map((r) => r.title),
      sanitized_preview_json: sanitizedRequestJson
    };
  });
}
function enqueueMatchingJob() {
  const store = getStore();
  const providerInfo = getActiveProvider();
  if (providerInfo.mode === "unconfigured") {
    throw new Error(
      "Aktif yapay zeka ba\u011Flant\u0131s\u0131 yok. Ba\u011Flant\u0131 Ayarlar\u0131\u2019ndan Strata sunucusunu ba\u011Flay\u0131n veya AI Studio GEMINI_API_KEY ayarlay\u0131n."
    );
  }
  if (store.students.length < store.rules.min_team_size) {
    throw new Error(
      `E\u015Fle\u015Ftirme i\xE7in en az ${store.rules.min_team_size} \xF6\u011Frenci gereklidir.`
    );
  }
  const batches = buildMatchingBatches(store.students, store.rules);
  const jobId = `job_${crypto2.randomBytes(4).toString("hex")}`;
  const job = {
    id: jobId,
    status: "queued",
    stage: "S\u0131rada",
    progress_pct: 5,
    provider: providerInfo.mode === "strata" ? "strata" : "gemini",
    model: providerInfo.model || "bilinmiyor",
    total_students: store.students.length,
    total_batches: batches.length,
    completed_batches: 0,
    teams_created: 0,
    unmatched_student_ids: [],
    created_at: (/* @__PURE__ */ new Date()).toISOString(),
    audit_logs: [],
    ephemeral_map_size: 0
  };
  store.jobs.unshift(job);
  if (store.jobs.length > 20) store.jobs = store.jobs.slice(0, 20);
  saveStore(store);
  queue.push(jobId);
  void processQueue();
  return job;
}
async function processQueue() {
  if (processing) return;
  processing = true;
  while (queue.length > 0) {
    const jobId = queue.shift();
    activeJobId = jobId;
    await runSingleJob(jobId);
    activeJobId = null;
  }
  processing = false;
}
async function runSingleJob(jobId) {
  const store = getStore();
  const job = store.jobs.find((j) => j.id === jobId);
  if (!job) return;
  try {
    job.status = "running";
    job.started_at = (/* @__PURE__ */ new Date()).toISOString();
    job.stage = "Vekt\xF6r Havuzlar\u0131";
    job.progress_pct = 12;
    saveStore(store);
    const batches = buildMatchingBatches(store.students, store.rules);
    job.total_batches = batches.length;
    const newTeams = [];
    const matchedStudentIds = /* @__PURE__ */ new Set();
    const auditLogs = [];
    const usedGlobalAnon = /* @__PURE__ */ new Set();
    let totalEphemeral = 0;
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      const batchStart = Date.now();
      const idToAnon = /* @__PURE__ */ new Map();
      const anonToId = /* @__PURE__ */ new Map();
      for (const s of batch.students) {
        const anon = generateAnonId(usedGlobalAnon);
        idToAnon.set(s.id, anon);
        anonToId.set(anon, s.id);
      }
      totalEphemeral += idToAnon.size;
      const providerNow = getActiveProvider();
      const sendUnmasked = job.provider === "strata" && providerNow.mode === "strata" && Boolean(providerNow.sendUnmasked);
      const allowedAnonIds = Array.from(anonToId.keys());
      const candidates = buildBatchCandidatePayload(batch.students, idToAnon, sendUnmasked);
      const queryText = batch.students.map((s) => buildStudentVectorText(s)).join(" ");
      const ragChunks = retrieveRelevantChunks(queryText, store.regulations, batch.track, 4);
      const simHints = computeBatchSimilaritySummary(batch.students, idToAnon);
      job.stage = job.provider === "strata" ? "Strata (1 Thread) E\u015Fle\u015Ftirme" : "Gemini \xD6nizleme E\u015Fle\u015Ftirme";
      job.progress_pct = Math.round(15 + i / Math.max(batches.length, 1) * 65);
      saveStore(store);
      let lastRaw = "";
      let lastSanitizedReq = "";
      let lastErrors = [];
      let usedModel = job.model;
      let usedProvider = job.provider;
      let attempts = 0;
      let acceptedTeams = [];
      let acceptedUnmatched = [...allowedAnonIds];
      for (let attempt = 1; attempt <= 2; attempt++) {
        attempts = attempt;
        const { systemPrompt, userPrompt, sanitizedRequestJson } = buildPrompts({
          poolLabel: batch.label,
          candidates,
          similarityHints: simHints,
          ragChunks,
          rules: store.rules,
          unmasked: sendUnmasked,
          retryErrors: attempt === 2 ? lastErrors : void 0
        });
        lastSanitizedReq = sanitizedRequestJson;
        const llmRes = await callLLMForMatching({
          systemPrompt,
          userPrompt,
          rules: store.rules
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
          acceptedTeams = validation.teams;
          acceptedUnmatched = validation.unmatched_ids;
          if (acceptedTeams.length === 0) {
            throw new Error(
              `Model JSON do\u011Frulamas\u0131 2 denemede ba\u015Far\u0131s\u0131z oldu: ${lastErrors.join(" | ")}`
            );
          }
        }
      }
      job.stage = "AR \xC7\xF6z\xFCmleme";
      job.progress_pct = Math.round(15 + (i + 0.85) / Math.max(batches.length, 1) * 75);
      saveStore(store);
      const now = (/* @__PURE__ */ new Date()).toISOString();
      const ragTitles = Array.from(new Set(ragChunks.map((c) => c.title)));
      for (const t of acceptedTeams) {
        const realMemberIds = [];
        const rolesByStudentId = {};
        const memberAnonMap = {};
        for (const anonId of t.member_ids) {
          const internalId = anonToId.get(anonId);
          if (!internalId) continue;
          realMemberIds.push(internalId);
          rolesByStudentId[internalId] = t.roles[anonId] || "Ara\u015Ft\u0131rma";
          memberAnonMap[internalId] = anonId;
          matchedStudentIds.add(internalId);
        }
        if (realMemberIds.length < store.rules.min_team_size) continue;
        const firstStudent = store.students.find((s) => s.id === realMemberIds[0]);
        newTeams.push({
          id: `team_${crypto2.randomBytes(4).toString("hex")}`,
          job_id: jobId,
          team_name: t.team_name,
          track: firstStudent?.filter_payload.track || "Teknofest",
          grade_band: firstStudent?.filter_payload.grade_band || "Lise",
          shared_vision_score: t.shared_vision_score,
          roles: rolesByStudentId,
          member_ids: realMemberIds,
          member_anon_map: memberAnonMap,
          rationale: t.rationale,
          status: "proposed",
          created_at: now,
          updated_at: now,
          rag_titles: ragTitles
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
          snippet: c.text.slice(0, 180) + (c.text.length > 180 ? "\u2026" : ""),
          score: c.score
        })),
        sanitized_request_json: lastSanitizedReq,
        raw_response_json: lastRaw,
        teams_created: acceptedTeams.length,
        unmatched_count: acceptedUnmatched.length,
        provider_used: usedProvider === "strata" ? "Strata (Yerel)" : "Gemini \xD6nizleme",
        model_used: usedModel,
        duration_ms: Date.now() - batchStart,
        attempt_count: attempts
      });
      job.completed_batches = i + 1;
      job.audit_logs = auditLogs;
      saveStore(store);
    }
    const allUnmatchedIds = store.students.map((s) => s.id).filter((id) => !matchedStudentIds.has(id));
    store.teams = newTeams;
    store.unmatched_student_ids = allUnmatchedIds;
    job.teams_created = newTeams.length;
    job.unmatched_student_ids = allUnmatchedIds;
    job.ephemeral_map_size = totalEphemeral;
    job.stage = "Tamamland\u0131";
    job.status = "completed";
    job.progress_pct = 100;
    job.completed_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStore(store);
  } catch (err) {
    job.status = "failed";
    job.stage = "Hata";
    job.error_message = err instanceof Error ? err.message : "Bilinmeyen e\u015Fle\u015Ftirme hatas\u0131.";
    job.completed_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStore(store);
  }
}

// server/updater.ts
import { execFile } from "node:child_process";
import crypto3 from "node:crypto";
import fs2 from "node:fs";
import path3 from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var PROJECT_ROOT2 = path3.resolve(process.cwd());
var UPDATE_CONFIG_PATH = path3.join(PROJECT_ROOT2, ".update-config.json");
var DEPS_HASH_PATH = path3.join(PROJECT_ROOT2, ".deps-hash");
var UPDATE_RESTART_EXIT_CODE = 75;
function validateGitRemoteUrl(rawUrl) {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    throw new Error("GitHub depo adresi bo\u015F b\u0131rak\u0131lamaz (\xF6r. https://github.com/kullanici/tunga-ai.git).");
  }
  if (trimmed.startsWith("-")) {
    throw new Error("Ge\xE7ersiz depo adresi.");
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Ge\xE7ersiz URL format\u0131. \xD6rnek: https://github.com/kullanici/tunga-ai.git");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("G\xFCvenlik nedeniyle yaln\u0131zca https:// Git depo adresleri desteklenir.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL i\xE7inde kullan\u0131c\u0131 ad\u0131 veya token bulundurmay\u0131n.");
  }
  if (!parsed.pathname || parsed.pathname === "/") {
    throw new Error("Depo yolu eksik (\xF6r. https://github.com/kullanici/tunga-ai.git).");
  }
  return parsed.toString().replace(/\/+$/, "");
}
function didDependenciesChange(changedFiles) {
  return changedFiles.some((f) => {
    const base = f.trim().replace(/^\/+/, "");
    return base === "package.json" || base === "package-lock.json";
  });
}
function computePackageJsonHash() {
  const pkgPath = path3.join(PROJECT_ROOT2, "package.json");
  const lockPath = path3.join(PROJECT_ROOT2, "package-lock.json");
  const h = crypto3.createHash("sha256");
  if (fs2.existsSync(pkgPath)) {
    h.update(fs2.readFileSync(pkgPath));
  }
  if (fs2.existsSync(lockPath)) {
    h.update(fs2.readFileSync(lockPath));
  }
  return h.digest("hex");
}
function saveDepsHash() {
  try {
    fs2.writeFileSync(DEPS_HASH_PATH, computePackageJsonHash(), "utf8");
  } catch {
  }
}
function readUpdatePreferences() {
  if (!fs2.existsSync(UPDATE_CONFIG_PATH)) {
    return { autoCheckOnLaunch: true, autoApplyOnLaunch: true };
  }
  try {
    const raw = JSON.parse(fs2.readFileSync(UPDATE_CONFIG_PATH, "utf8"));
    return {
      autoCheckOnLaunch: raw.autoCheckOnLaunch !== false,
      autoApplyOnLaunch: raw.autoApplyOnLaunch !== false
    };
  } catch {
    return { autoCheckOnLaunch: true, autoApplyOnLaunch: true };
  }
}
function writeUpdatePreferences(prefs) {
  const current = readUpdatePreferences();
  const next = {
    autoCheckOnLaunch: typeof prefs.autoCheckOnLaunch === "boolean" ? prefs.autoCheckOnLaunch : current.autoCheckOnLaunch,
    autoApplyOnLaunch: typeof prefs.autoApplyOnLaunch === "boolean" ? prefs.autoApplyOnLaunch : current.autoApplyOnLaunch
  };
  fs2.writeFileSync(UPDATE_CONFIG_PATH, JSON.stringify(next, null, 2), "utf8");
  return next;
}
async function runCmd(cmd, args, timeoutMs = 12e4) {
  const { stdout } = await execFileAsync(cmd, args, {
    cwd: PROJECT_ROOT2,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024
  });
  return (stdout || "").trim();
}
async function isGitRepository() {
  try {
    const out = await runCmd("git", ["rev-parse", "--is-inside-work-tree"], 1e4);
    return out === "true";
  } catch {
    return false;
  }
}
async function getCurrentBranch() {
  try {
    const b = await runCmd("git", ["rev-parse", "--abbrev-ref", "HEAD"], 1e4);
    if (b && b !== "HEAD") return b;
  } catch {
  }
  try {
    const sym = await runCmd("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], 1e4);
    if (sym.startsWith("origin/")) return sym.slice("origin/".length);
  } catch {
  }
  return "main";
}
async function checkForUpdates(fetchRemote = true) {
  const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
  const preferences = readUpdatePreferences();
  const isRepo = await isGitRepository();
  if (!isRepo) {
    return {
      isGitRepo: false,
      remoteUrl: null,
      branch: null,
      currentCommit: null,
      currentMessage: null,
      currentDate: null,
      remoteCommit: null,
      commitsBehind: 0,
      pendingChanges: [],
      depsWillChange: false,
      dirtyTrackedFiles: 0,
      updateAvailable: false,
      checkedAt,
      preferences
    };
  }
  let remoteUrl = null;
  try {
    remoteUrl = await runCmd("git", ["remote", "get-url", "origin"], 1e4);
  } catch {
    remoteUrl = null;
  }
  const branch = await getCurrentBranch();
  let currentCommit = null;
  let currentMessage = null;
  let currentDate = null;
  try {
    const logLine = await runCmd("git", ["log", "-1", "--format=%h%x1f%s%x1f%cs"], 1e4);
    const [h, m, d] = logLine.split("");
    currentCommit = h || null;
    currentMessage = m || null;
    currentDate = d || null;
  } catch {
  }
  let dirtyTrackedFiles = 0;
  try {
    const statusOut = await runCmd("git", ["status", "--porcelain", "--untracked-files=no"], 1e4);
    dirtyTrackedFiles = statusOut ? statusOut.split("\n").filter(Boolean).length : 0;
  } catch {
    dirtyTrackedFiles = 0;
  }
  if (!remoteUrl) {
    return {
      isGitRepo: true,
      remoteUrl: null,
      branch,
      currentCommit,
      currentMessage,
      currentDate,
      remoteCommit: null,
      commitsBehind: 0,
      pendingChanges: [],
      depsWillChange: false,
      dirtyTrackedFiles,
      updateAvailable: false,
      checkedAt,
      preferences,
      error: "Git deposunda \u201Corigin\u201D uzak adresi tan\u0131ml\u0131 de\u011Fil."
    };
  }
  try {
    if (fetchRemote) {
      await runCmd("git", ["fetch", "--quiet", "origin", branch], 3e4);
    }
    const targetRef = `origin/${branch}`;
    const remoteCommit = await runCmd("git", ["rev-parse", "--short", targetRef], 1e4);
    const countStr = await runCmd("git", ["rev-list", "--count", `HEAD..${targetRef}`], 1e4);
    const commitsBehind = Number.parseInt(countStr, 10) || 0;
    let pendingChanges = [];
    let depsWillChange = false;
    if (commitsBehind > 0) {
      const logRaw = await runCmd(
        "git",
        ["log", `HEAD..${targetRef}`, "-n", "5", "--format=%h%x1f%s%x1f%cs"],
        1e4
      );
      pendingChanges = logRaw ? logRaw.split("\n").filter(Boolean).map((line) => {
        const [hash, message, date] = line.split("");
        return { hash: hash || "", message: message || "", date: date || "" };
      }) : [];
      const diffOut = await runCmd("git", ["diff", "--name-only", `HEAD..${targetRef}`], 1e4);
      const changedFiles = diffOut ? diffOut.split("\n").filter(Boolean) : [];
      depsWillChange = didDependenciesChange(changedFiles);
    }
    return {
      isGitRepo: true,
      remoteUrl,
      branch,
      currentCommit,
      currentMessage,
      currentDate,
      remoteCommit,
      commitsBehind,
      pendingChanges,
      depsWillChange,
      dirtyTrackedFiles,
      updateAvailable: commitsBehind > 0,
      checkedAt,
      preferences
    };
  } catch (err) {
    return {
      isGitRepo: true,
      remoteUrl,
      branch,
      currentCommit,
      currentMessage,
      currentDate,
      remoteCommit: null,
      commitsBehind: 0,
      pendingChanges: [],
      depsWillChange: false,
      dirtyTrackedFiles,
      updateAvailable: false,
      checkedAt,
      preferences,
      error: `Uzak depo kontrol edilemedi: ${err instanceof Error ? err.message.slice(0, 200) : "A\u011F hatas\u0131"}`
    };
  }
}
async function connectGitRemote(rawUrl) {
  const safeUrl = validateGitRemoteUrl(rawUrl);
  const alreadyRepo = await isGitRepository();
  if (!alreadyRepo) {
    await runCmd("git", ["init"], 15e3);
  }
  try {
    await runCmd("git", ["remote", "get-url", "origin"], 1e4);
    await runCmd("git", ["remote", "set-url", "origin", safeUrl], 1e4);
  } catch {
    await runCmd("git", ["remote", "add", "origin", safeUrl], 1e4);
  }
  let branch = "main";
  try {
    const lsOut = await runCmd("git", ["ls-remote", "--symref", "origin", "HEAD"], 2e4);
    const match = lsOut.match(/ref:\s+refs\/heads\/([^\s]+)\s+HEAD/);
    if (match && match[1]) branch = match[1];
  } catch {
    throw new Error("GitHub deposuna eri\u015Filemedi. Depo adresini ve internet ba\u011Flant\u0131s\u0131n\u0131 kontrol edin.");
  }
  await runCmd("git", ["fetch", "origin", branch], 45e3);
  let hasHead = false;
  try {
    await runCmd("git", ["rev-parse", "HEAD"], 1e4);
    hasHead = true;
  } catch {
    hasHead = false;
  }
  if (!hasHead) {
    await runCmd("git", ["checkout", "-B", branch, "--track", `origin/${branch}`], 2e4).catch(
      async () => {
        await runCmd("git", ["reset", "--hard", `origin/${branch}`], 2e4);
        await runCmd("git", ["branch", "-M", branch], 1e4);
        await runCmd("git", ["branch", `--set-upstream-to=origin/${branch}`, branch], 1e4);
      }
    );
  }
  return checkForUpdates(false);
}
async function applyUpdate() {
  const isRepo = await isGitRepository();
  if (!isRepo) {
    throw new Error("Bu klas\xF6r hen\xFCz bir Git deposuna ba\u011Fl\u0131 de\u011Fil. \xD6nce GitHub depo adresini ba\u011Flay\u0131n.");
  }
  const statusOut = await runCmd("git", ["status", "--porcelain", "--untracked-files=no"], 1e4);
  if (statusOut.trim().length > 0) {
    throw new Error(
      "Yerel kaynak dosyalarda kaydedilmemi\u015F de\u011Fi\u015Fiklikler var. Veri kayb\u0131n\u0131 \xF6nlemek i\xE7in otomatik g\xFCncelleme durduruldu (data/ ve .local-config.json bu kontrolden muaft\u0131r)."
    );
  }
  const branch = await getCurrentBranch();
  const oldHead = await runCmd("git", ["rev-parse", "HEAD"], 1e4);
  const oldShort = oldHead.slice(0, 7);
  await runCmd("git", ["fetch", "origin", branch], 45e3);
  await runCmd("git", ["pull", "--ff-only", "origin", branch], 45e3);
  const newHead = await runCmd("git", ["rev-parse", "HEAD"], 1e4);
  const newShort = newHead.slice(0, 7);
  if (oldHead === newHead) {
    return {
      ok: true,
      fromCommit: oldShort,
      toCommit: newShort,
      depsInstalled: false,
      rebuilt: false,
      willRestart: false,
      message: "Uygulama zaten g\xFCncel."
    };
  }
  const diffOut = await runCmd("git", ["diff", "--name-only", oldHead, newHead], 1e4);
  const changedFiles = diffOut ? diffOut.split("\n").filter(Boolean) : [];
  const needInstall = didDependenciesChange(changedFiles);
  if (needInstall) {
    await runCmd("npm", ["install", "--no-audit", "--no-fund"], 18e4);
    saveDepsHash();
  }
  await runCmd("npm", ["run", "build"], 18e4);
  return {
    ok: true,
    fromCommit: oldShort,
    toCommit: newShort,
    depsInstalled: needInstall,
    rebuilt: true,
    willRestart: true,
    message: needInstall ? `G\xFCncellendi (${oldShort} \u2192 ${newShort}), yeni paketler kuruldu ve yeniden derlendi. Sunucu yeniden ba\u015Flat\u0131l\u0131yor...` : `G\xFCncellendi (${oldShort} \u2192 ${newShort}), npm install atland\u0131 (paketler de\u011Fi\u015Fmedi) ve yeniden derlendi. Sunucu yeniden ba\u015Flat\u0131l\u0131yor...`
  };
}

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var isProduction = process.env.NODE_ENV === "production";
var app = express();
app.disable("x-powered-by");
app.set("trust proxy", false);
app.use(express.json({ limit: "6mb" }));
var upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});
function isLoopbackRequest(req) {
  const remote = req.socket.remoteAddress || "";
  const forwarded = req.headers["x-forwarded-for"];
  if (forwarded && String(forwarded).trim().length > 0) {
    const firstIp = String(forwarded).split(",")[0].trim();
    if (firstIp !== "127.0.0.1" && firstIp !== "::1" && firstIp !== "::ffff:127.0.0.1") {
      return false;
    }
  }
  return remote === "127.0.0.1" || remote === "::1" || remote === "::ffff:127.0.0.1";
}
function requireLoopback(req, res, next) {
  if (!isLoopbackRequest(req)) {
    return res.status(403).json({
      error: "Strata ba\u011Flant\u0131 ayarlar\u0131 g\xFCvenlik gere\u011Fi yaln\u0131zca kendi bilgisayar\u0131n\u0131zdan (http://localhost:3000) de\u011Fi\u015Ftirilebilir."
    });
  }
  next();
}
function sanitizeRoleList(input) {
  const rawList = Array.isArray(input) ? input : typeof input === "string" ? input.split(/[,;|/]+/) : [];
  const valid = /* @__PURE__ */ new Set();
  for (const item of rawList) {
    const cleaned = String(item || "").trim().toLocaleLowerCase("tr-TR");
    const matched = ALL_ROLES.find((r) => r.toLocaleLowerCase("tr-TR") === cleaned);
    if (matched) valid.add(matched);
  }
  return valid.size > 0 ? Array.from(valid) : ["Ara\u015Ft\u0131rma"];
}
function sanitizeGradeBand(input) {
  const val = String(input || "").trim().toLocaleLowerCase("tr-TR");
  if (val.includes("orta")) return "Ortaokul";
  if (val.includes("lise")) return "Lise";
  const match = ALL_GRADE_BANDS.find((g) => g.toLocaleLowerCase("tr-TR") === val);
  return match || "Lise";
}
function sanitizeTrack(input) {
  const val = String(input || "").trim().toLocaleLowerCase("tr-TR");
  if (val.includes("bilsem") || val.includes("bi\u0307lsem")) return "B\u0130LSEM";
  if (val.includes("t\xFCbitak") || val.includes("tubitak")) return "T\xDCB\u0130TAK";
  if (val.includes("tekno")) return "Teknofest";
  const match = ALL_TRACKS.find((t) => t.toLocaleLowerCase("tr-TR") === val);
  return match || "Teknofest";
}
function formatStudentForClient(student) {
  return {
    ...student,
    masked_name: maskTurkishName(student.private_vault.real_name)
  };
}
function buildTeamViews(viewMode) {
  const store = getStore();
  const studentMap = new Map(store.students.map((s) => [s.id, s]));
  const teams = store.teams.map((t) => {
    const members = t.member_ids.map((studentId) => {
      const s = studentMap.get(studentId);
      if (!s) return null;
      const anonId = t.member_anon_map[studentId] || s.filter_payload.anon_id;
      const masked = maskTurkishName(s.private_vault.real_name);
      const base = {
        student_id: s.id,
        anon_id: anonId,
        assigned_role: t.roles[studentId] || s.filter_payload.role_preferences[0] || "\xDCye",
        masked_name: masked,
        display_name: viewMode === "anon" ? anonId : viewMode === "local" ? s.private_vault.real_name : masked,
        institution_code: s.filter_payload.institution_code,
        grade_band: s.filter_payload.grade_band,
        skills: s.filter_payload.skills,
        weekly_hours: s.filter_payload.weekly_hours
      };
      if (viewMode === "local") {
        base.real_name = s.private_vault.real_name;
        base.email = s.private_vault.email;
        base.phone = s.private_vault.phone;
        base.institution_name = s.private_vault.institution_name;
      }
      return base;
    }).filter((m) => m !== null);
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
      members
    };
  });
  const assignedSet = /* @__PURE__ */ new Set();
  for (const t of store.teams) {
    for (const id of t.member_ids) assignedSet.add(id);
  }
  const unmatched = store.students.filter((s) => !assignedSet.has(s.id)).map((s) => {
    const masked = maskTurkishName(s.private_vault.real_name);
    return {
      id: s.id,
      anon_id: s.filter_payload.anon_id,
      display_name: viewMode === "anon" ? s.filter_payload.anon_id : viewMode === "local" ? s.private_vault.real_name : masked,
      masked_name: masked,
      ...viewMode === "local" ? {
        real_name: s.private_vault.real_name,
        institution_name: s.private_vault.institution_name
      } : {},
      grade_band: s.filter_payload.grade_band,
      track: s.filter_payload.track,
      role_preferences: s.filter_payload.role_preferences,
      skills: s.filter_payload.skills,
      weekly_hours: s.filter_payload.weekly_hours,
      institution_code: s.filter_payload.institution_code
    };
  });
  return { teams, unmatched };
}
app.get("/api/health", (req, res) => {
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
      regulations: store.regulations.length
    },
    isLoopbackRequest: isLoopbackRequest(req)
  });
});
app.get("/api/settings", (req, res) => {
  const provider = getActiveProvider();
  const local = readLocalStrataConfig();
  res.json({
    mode: provider.mode,
    strata: {
      enabled: Boolean(local?.enabled),
      baseUrl: local?.baseUrl || "",
      model: local?.model || "",
      hasApiKey: Boolean(local?.apiKey),
      maskedApiKey: local?.apiKey ? maskApiKey(local.apiKey) : "",
      sendUnmasked: Boolean(local?.sendUnmasked),
      updatedAt: local?.updatedAt || null
    },
    geminiAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
    isLoopbackRequest: isLoopbackRequest(req),
    storagePath: STORE_PATH
  });
});
app.post("/api/settings/test-strata", requireLoopback, async (req, res) => {
  try {
    const existing = readLocalStrataConfig();
    const rawBaseUrl = String(req.body?.baseUrl || existing?.baseUrl || "").trim();
    const inputKey = String(req.body?.apiKey || "").trim();
    const apiKey = inputKey && !inputKey.includes("\u2022\u2022\u2022\u2022") ? inputKey : existing?.apiKey || "";
    const result = await testStrataConnection(rawBaseUrl, apiKey);
    const sendUnmasked = req.body?.sendUnmasked !== void 0 ? Boolean(req.body.sendUnmasked) : Boolean(existing?.sendUnmasked);
    writeLocalStrataConfig({
      enabled: true,
      baseUrl: result.baseUrl,
      model: result.detectedModel,
      apiKey,
      sendUnmasked,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    res.json({
      ok: true,
      baseUrl: result.baseUrl,
      maskedUrl: maskUrl(result.baseUrl),
      models: result.models,
      detectedModel: result.detectedModel,
      maskedApiKey: result.maskedKey,
      message: `Ba\u011Flant\u0131 ba\u015Far\u0131l\u0131! Model otomatik alg\u0131land\u0131: ${result.detectedModel}`
    });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Strata ba\u011Flant\u0131 testi ba\u015Far\u0131s\u0131z."
    });
  }
});
app.put("/api/settings/strata", requireLoopback, (req, res) => {
  try {
    const existing = readLocalStrataConfig();
    const baseUrl = validateStrataBaseUrl(String(req.body?.baseUrl || existing?.baseUrl || ""));
    const model = String(req.body?.model || existing?.model || "").trim();
    const rawKey = String(req.body?.apiKey || "").trim();
    const apiKey = rawKey && !rawKey.includes("\u2022\u2022\u2022\u2022") ? rawKey : existing?.apiKey || "";
    if (!apiKey) {
      return res.status(400).json({
        error: "L\xFCtfen ge\xE7erli bir Strata API anahtar\u0131 (sk-strata-...) girin."
      });
    }
    const sendUnmasked = req.body?.sendUnmasked !== void 0 ? Boolean(req.body.sendUnmasked) : Boolean(existing?.sendUnmasked);
    writeLocalStrataConfig({
      enabled: true,
      baseUrl,
      model,
      apiKey,
      sendUnmasked,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString()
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
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      }
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "Ayarlar kaydedilemedi."
    });
  }
});
app.post("/api/settings/clear-strata", requireLoopback, (_req, res) => {
  clearLocalStrataConfig();
  const provider = getActiveProvider();
  res.json({ ok: true, mode: provider.mode, providerLabel: provider.providerLabel });
});
app.get("/api/update/status", requireLoopback, async (req, res) => {
  try {
    const fetchRemote = String(req.query.fetch || "1") !== "0";
    const status = await checkForUpdates(fetchRemote);
    res.json(status);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "G\xFCncelleme durumu al\u0131namad\u0131."
    });
  }
});
app.put("/api/update/preferences", requireLoopback, (req, res) => {
  try {
    const prefs = writeUpdatePreferences({
      autoCheckOnLaunch: req.body?.autoCheckOnLaunch,
      autoApplyOnLaunch: req.body?.autoApplyOnLaunch
    });
    res.json({ ok: true, preferences: prefs });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : "G\xFCncelleme tercihleri kaydedilemedi."
    });
  }
});
app.post("/api/update/connect-repo", requireLoopback, async (req, res) => {
  try {
    const repoUrl = String(req.body?.repoUrl || "").trim();
    const status = await connectGitRemote(repoUrl);
    res.json({ ok: true, status });
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "Depo ba\u011Flanamad\u0131."
    });
  }
});
app.post("/api/update/apply", requireLoopback, async (_req, res) => {
  try {
    const result = await applyUpdate();
    res.json(result);
    if (result.willRestart) {
      setTimeout(() => {
        process.exit(UPDATE_RESTART_EXIT_CODE);
      }, 600);
    }
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : "G\xFCncelleme uygulanamad\u0131."
    });
  }
});
app.get("/api/students", (_req, res) => {
  const store = getStore();
  res.json({
    students: store.students.map(formatStudentForClient),
    demoCount: store.students.filter((s) => s.is_demo).length
  });
});
app.get("/api/students/imports", (_req, res) => {
  const store = getStore();
  res.json({ importedFiles: store.imported_files });
});
app.delete("/api/students/imports/:importId", (req, res) => {
  const store = getStore();
  const importId = String(req.params.importId || "").trim();
  const record = store.imported_files.find((f) => f.id === importId);
  if (!record) {
    return res.status(404).json({ error: "\u0130\xE7e aktar\u0131lan dosya kayd\u0131 bulunamad\u0131." });
  }
  const removeSet = new Set(record.student_ids);
  const beforeStudents = store.students.length;
  store.students = store.students.filter((s) => !removeSet.has(s.id));
  const removedStudents = beforeStudents - store.students.length;
  store.teams = store.teams.map((t) => ({
    ...t,
    member_ids: t.member_ids.filter((mid) => !removeSet.has(mid))
  })).filter((t) => t.member_ids.length > 0);
  store.unmatched_student_ids = store.unmatched_student_ids.filter(
    (uid) => !removeSet.has(uid)
  );
  store.imported_files = store.imported_files.filter((f) => f.id !== importId);
  saveStore(store);
  res.json({
    ok: true,
    removedStudents,
    remainingStudents: store.students.length
  });
});
app.post("/api/students", (req, res) => {
  try {
    const body = req.body || {};
    const realName = String(body.real_name || "").replace(/\s+/g, " ").trim();
    if (!realName) {
      return res.status(400).json({ error: "\xD6\u011Frenci ad\u0131 soyad\u0131 zorunludur." });
    }
    const kvkkConsent = Boolean(body.kvkk_consent);
    if (!kvkkConsent) {
      return res.status(400).json({ error: "KVKK ayd\u0131nlatma ve onay kutusu i\u015Faretlenmelidir." });
    }
    const store = getStore();
    const usedAnon = new Set(store.students.map((s) => s.filter_payload.anon_id));
    const institutionName = String(body.institution_name || "").trim();
    const rawFields = {
      project_idea: String(body.project_idea || "").trim(),
      problem_interest: String(body.problem_interest || "").trim(),
      team_expectation: String(body.team_expectation || "").trim(),
      portfolio_summary: String(body.portfolio_summary || "").trim()
    };
    const { scrubbed, warnings } = scrubVectorFields(rawFields, {
      realName,
      institutionName
    });
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const record = {
      id: `stu_${crypto4.randomBytes(4).toString("hex")}`,
      is_demo: false,
      created_at: now,
      updated_at: now,
      private_vault: {
        real_name: realName,
        email: String(body.email || "").trim(),
        phone: String(body.phone || "").trim(),
        institution_name: institutionName,
        kvkk_consent_at: now
      },
      filter_payload: {
        anon_id: generateAnonId(usedAnon),
        role_preferences: sanitizeRoleList(body.role_preferences),
        skills: normalizeSkills(body.skills || []),
        grade_band: sanitizeGradeBand(body.grade_band),
        track: sanitizeTrack(body.track),
        institution_code: getOrAssignInstitutionCode(store, institutionName),
        weekly_hours: Math.max(1, Math.min(40, Number(body.weekly_hours) || 6))
      },
      vector_text_fields: scrubbed,
      raw_vector_text_fields: rawFields,
      pii_warnings: warnings,
      vector_ready: Boolean(
        scrubbed.project_idea || scrubbed.problem_interest || scrubbed.portfolio_summary
      )
    };
    store.students.unshift(record);
    saveStore(store);
    res.status(201).json({ student: formatStudentForClient(record) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "\xD6\u011Frenci eklenemedi." });
  }
});
app.put("/api/students/:id", (req, res) => {
  const store = getStore();
  const idx = store.students.findIndex((s) => s.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: "\xD6\u011Frenci bulunamad\u0131." });
  const body = req.body || {};
  const existing = store.students[idx];
  const realName = String(body.real_name ?? existing.private_vault.real_name).replace(/\s+/g, " ").trim();
  const institutionName = String(body.institution_name ?? existing.private_vault.institution_name).trim();
  const rawFields = {
    project_idea: String(body.project_idea ?? existing.raw_vector_text_fields?.project_idea ?? existing.vector_text_fields.project_idea).trim(),
    problem_interest: String(body.problem_interest ?? existing.raw_vector_text_fields?.problem_interest ?? existing.vector_text_fields.problem_interest).trim(),
    team_expectation: String(body.team_expectation ?? existing.raw_vector_text_fields?.team_expectation ?? existing.vector_text_fields.team_expectation).trim(),
    portfolio_summary: String(body.portfolio_summary ?? existing.raw_vector_text_fields?.portfolio_summary ?? existing.vector_text_fields.portfolio_summary).trim()
  };
  const { scrubbed, warnings } = scrubVectorFields(rawFields, { realName, institutionName });
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const updated = {
    ...existing,
    is_demo: false,
    updated_at: now,
    private_vault: {
      real_name: realName,
      email: String(body.email ?? existing.private_vault.email).trim(),
      phone: String(body.phone ?? existing.private_vault.phone).trim(),
      institution_name: institutionName,
      kvkk_consent_at: existing.private_vault.kvkk_consent_at || now
    },
    filter_payload: {
      ...existing.filter_payload,
      role_preferences: body.role_preferences ? sanitizeRoleList(body.role_preferences) : existing.filter_payload.role_preferences,
      skills: body.skills !== void 0 ? normalizeSkills(body.skills) : existing.filter_payload.skills,
      grade_band: body.grade_band ? sanitizeGradeBand(body.grade_band) : existing.filter_payload.grade_band,
      track: body.track ? sanitizeTrack(body.track) : existing.filter_payload.track,
      institution_code: getOrAssignInstitutionCode(store, institutionName),
      weekly_hours: body.weekly_hours !== void 0 ? Math.max(1, Math.min(40, Number(body.weekly_hours) || 6)) : existing.filter_payload.weekly_hours
    },
    vector_text_fields: scrubbed,
    raw_vector_text_fields: rawFields,
    pii_warnings: warnings,
    vector_ready: Boolean(
      scrubbed.project_idea || scrubbed.problem_interest || scrubbed.portfolio_summary
    )
  };
  store.students[idx] = updated;
  saveStore(store);
  res.json({ student: formatStudentForClient(updated) });
});
app.delete("/api/students/:id", (req, res) => {
  const store = getStore();
  const id = req.params.id;
  const before = store.students.length;
  store.students = store.students.filter((s) => s.id !== id);
  if (store.students.length === before) {
    return res.status(404).json({ error: "\xD6\u011Frenci bulunamad\u0131." });
  }
  store.teams = store.teams.map((t) => ({
    ...t,
    member_ids: t.member_ids.filter((mid) => mid !== id)
  })).filter((t) => t.member_ids.length > 0);
  store.unmatched_student_ids = store.unmatched_student_ids.filter((uid) => uid !== id);
  store.imported_files = store.imported_files.map((f) => {
    const nextIds = f.student_ids.filter((sid) => sid !== id);
    return { ...f, student_ids: nextIds, count: nextIds.length };
  }).filter((f) => f.student_ids.length > 0);
  saveStore(store);
  res.json({ ok: true });
});
app.post("/api/students/:id/document", upload.single("file"), async (req, res) => {
  try {
    const store = getStore();
    const student = store.students.find((s) => s.id === req.params.id);
    if (!student) return res.status(404).json({ error: "\xD6\u011Frenci bulunamad\u0131." });
    let extractedText = "";
    let fileName = "portfolyo.txt";
    if (req.file) {
      const parsed = await extractTextFromDocument(req.file.buffer, req.file.originalname);
      extractedText = parsed.text;
      fileName = parsed.fileName;
    } else if (req.body?.text) {
      extractedText = String(req.body.text).trim();
    } else {
      return res.status(400).json({ error: "L\xFCtfen bir PDF/DOCX/TXT dosyas\u0131 y\xFCkleyin veya metin girin." });
    }
    const trimmed = extractedText.replace(/\s+/g, " ").trim().slice(0, 1800);
    const { cleaned, warnings } = scrubPII(trimmed, {
      realName: student.private_vault.real_name,
      institutionName: student.private_vault.institution_name
    });
    student.raw_vector_text_fields = {
      ...student.raw_vector_text_fields || student.vector_text_fields,
      portfolio_summary: trimmed
    };
    student.vector_text_fields = {
      ...student.vector_text_fields,
      portfolio_summary: cleaned
    };
    student.pii_warnings = Array.from(/* @__PURE__ */ new Set([...student.pii_warnings, ...warnings]));
    student.portfolio_file_name = fileName;
    student.vector_ready = true;
    student.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStore(store);
    res.json({
      student: formatStudentForClient(student),
      extractedLength: trimmed.length,
      warnings
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Belge i\u015Flenemedi." });
  }
});
app.delete("/api/students/:id/document", (req, res) => {
  const store = getStore();
  const student = store.students.find((s) => s.id === req.params.id);
  if (!student) return res.status(404).json({ error: "\xD6\u011Frenci bulunamad\u0131." });
  const nextRawFields = {
    ...student.raw_vector_text_fields || student.vector_text_fields,
    portfolio_summary: ""
  };
  const { scrubbed, warnings } = scrubVectorFields(nextRawFields, {
    realName: student.private_vault.real_name,
    institutionName: student.private_vault.institution_name
  });
  delete student.portfolio_file_name;
  student.raw_vector_text_fields = nextRawFields;
  student.vector_text_fields = scrubbed;
  student.pii_warnings = warnings;
  student.vector_ready = Boolean(
    scrubbed.project_idea || scrubbed.problem_interest || scrubbed.portfolio_summary
  );
  student.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  saveStore(store);
  res.json({ student: formatStudentForClient(student) });
});
app.post("/api/students/import", (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      return res.status(400).json({ error: "\u0130\xE7e aktar\u0131lacak ge\xE7erli sat\u0131r bulunamad\u0131." });
    }
    const rawFileName = String(req.body?.file_name || "").trim();
    const safeFileName = rawFileName ? path4.basename(rawFileName.replace(/\\/g, "/")).slice(0, 140) || "ice-aktarim.csv" : "ice-aktarim.csv";
    const store = getStore();
    const usedAnon = new Set(store.students.map((s) => s.filter_payload.anon_id));
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const createdStudentIds = [];
    let importedCount = 0;
    let totalPiiWarnings = 0;
    for (const row of rows) {
      const realName = String(row?.real_name || "").replace(/\s+/g, " ").trim();
      if (!realName) continue;
      const institutionName = String(row?.institution_name || "").trim();
      const rawFields = {
        project_idea: String(row?.project_idea || "").trim(),
        problem_interest: String(row?.problem_interest || "").trim(),
        team_expectation: String(row?.team_expectation || "").trim(),
        portfolio_summary: String(row?.portfolio_summary || "").trim()
      };
      const { scrubbed, warnings } = scrubVectorFields(rawFields, {
        realName,
        institutionName
      });
      totalPiiWarnings += warnings.length;
      const studentId = `stu_${crypto4.randomBytes(4).toString("hex")}`;
      createdStudentIds.push(studentId);
      store.students.push({
        id: studentId,
        is_demo: false,
        created_at: now,
        updated_at: now,
        private_vault: {
          real_name: realName,
          email: String(row?.email || "").trim(),
          phone: String(row?.phone || "").trim(),
          institution_name: institutionName,
          kvkk_consent_at: now
        },
        filter_payload: {
          anon_id: generateAnonId(usedAnon),
          role_preferences: sanitizeRoleList(row?.role_preferences),
          skills: normalizeSkills(row?.skills || ""),
          grade_band: sanitizeGradeBand(row?.grade_band),
          track: sanitizeTrack(row?.track),
          institution_code: getOrAssignInstitutionCode(store, institutionName),
          weekly_hours: Math.max(1, Math.min(40, Number(row?.weekly_hours) || 6))
        },
        vector_text_fields: scrubbed,
        raw_vector_text_fields: rawFields,
        pii_warnings: warnings,
        vector_ready: true
      });
      importedCount++;
    }
    let importedFile = null;
    if (importedCount > 0) {
      importedFile = {
        id: `imp_${crypto4.randomBytes(4).toString("hex")}`,
        file_name: safeFileName,
        imported_at: now,
        student_ids: createdStudentIds,
        count: importedCount
      };
      store.imported_files.unshift(importedFile);
    }
    saveStore(store);
    res.status(201).json({
      ok: true,
      importedCount,
      totalPiiWarnings,
      totalStudents: store.students.length,
      importedFile
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "CSV i\xE7e aktar\u0131m hatas\u0131." });
  }
});
app.get("/api/students/:id/payload-preview", (req, res) => {
  const store = getStore();
  const student = store.students.find((s) => s.id === req.params.id);
  if (!student) return res.status(404).json({ error: "\xD6\u011Frenci bulunamad\u0131." });
  const { scrubbed, warnings } = scrubVectorFields(student.vector_text_fields, {
    realName: student.private_vault.real_name,
    institutionName: student.private_vault.institution_name
  });
  res.json({
    id: student.id,
    masked_name: maskTurkishName(student.private_vault.real_name),
    private_vault: student.private_vault,
    filter_payload: student.filter_payload,
    vector_text_fields: scrubbed,
    pii_warnings: Array.from(/* @__PURE__ */ new Set([...student.pii_warnings, ...warnings]))
  });
});
app.get("/api/regulations", (_req, res) => {
  const store = getStore();
  res.json({ regulations: store.regulations });
});
app.post("/api/regulations", upload.single("file"), async (req, res) => {
  try {
    let text = "";
    let sourceFileName;
    if (req.file) {
      const extracted = await extractTextFromDocument(req.file.buffer, req.file.originalname);
      text = extracted.text;
      sourceFileName = extracted.fileName;
    } else if (req.body?.text) {
      text = String(req.body.text).trim();
    }
    if (!text) {
      return res.status(400).json({ error: "Y\xF6netmelik metni bo\u015F olamaz. Dosya y\xFCkleyin veya metin yap\u0131\u015Ft\u0131r\u0131n." });
    }
    const title = String(req.body?.title || sourceFileName || "Yeni Y\xF6netmelik").trim();
    const trackRaw = String(req.body?.track || "Genel").trim();
    const track = trackRaw === "Genel" ? "Genel" : sanitizeTrack(trackRaw);
    const regId = `reg_${crypto4.randomBytes(4).toString("hex")}`;
    const chunks = chunkRegulationText(regId, text, 500, 800);
    const doc = {
      id: regId,
      title,
      track,
      source_file_name: sourceFileName,
      is_template: false,
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      char_count: text.length,
      chunks
    };
    const store = getStore();
    store.regulations.unshift(doc);
    saveStore(store);
    res.status(201).json({ regulation: doc });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Y\xF6netmelik eklenemedi." });
  }
});
app.delete("/api/regulations/:id", (req, res) => {
  const store = getStore();
  const before = store.regulations.length;
  store.regulations = store.regulations.filter((r) => r.id !== req.params.id);
  if (store.regulations.length === before) {
    return res.status(404).json({ error: "Y\xF6netmelik bulunamad\u0131." });
  }
  saveStore(store);
  res.json({ ok: true });
});
app.get("/api/rules", (_req, res) => {
  res.json({ rules: getStore().rules });
});
app.put("/api/rules", (req, res) => {
  const store = getStore();
  const b = req.body || {};
  const minSize = Math.max(2, Math.min(6, Number(b.min_team_size ?? store.rules.min_team_size) || 2));
  const maxSize = Math.max(minSize, Math.min(8, Number(b.max_team_size ?? store.rules.max_team_size) || 4));
  const rules = {
    min_team_size: minSize,
    max_team_size: maxSize,
    same_grade_band: Boolean(b.same_grade_band ?? store.rules.same_grade_band),
    same_institution: Boolean(b.same_institution ?? store.rules.same_institution),
    require_complementary_roles: Boolean(
      b.require_complementary_roles ?? store.rules.require_complementary_roles
    ),
    match_track: Boolean(b.match_track ?? store.rules.match_track),
    advisor_required: Boolean(b.advisor_required ?? store.rules.advisor_required),
    batch_size: Math.max(6, Math.min(25, Number(b.batch_size ?? store.rules.batch_size) || 18))
  };
  store.rules = rules;
  saveStore(store);
  res.json({ rules });
});
app.get("/api/matching/preview", (_req, res) => {
  res.json({
    batches: previewMatchingBatches(),
    provider: getActiveProvider(),
    queue: getQueueStatus()
  });
});
app.post("/api/matching/run", (_req, res) => {
  try {
    const job = enqueueMatchingJob();
    res.status(202).json({ job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "E\u015Fle\u015Ftirme ba\u015Flat\u0131lamad\u0131." });
  }
});
app.get("/api/matching/jobs", (_req, res) => {
  const store = getStore();
  res.json({ jobs: store.jobs, queue: getQueueStatus() });
});
app.get("/api/matching/jobs/:jobId", (req, res) => {
  const store = getStore();
  const job = store.jobs.find((j) => j.id === req.params.jobId);
  if (!job) return res.status(404).json({ error: "E\u015Fle\u015Ftirme i\u015Fi bulunamad\u0131." });
  res.json({ job, queue: getQueueStatus() });
});
app.get("/api/teams", (req, res) => {
  const viewParam = String(req.query.view || "masked");
  const viewMode = viewParam === "anon" || viewParam === "local" ? viewParam : "masked";
  res.json({
    view: viewMode,
    ...buildTeamViews(viewMode)
  });
});
app.patch("/api/teams/:teamId", (req, res) => {
  const store = getStore();
  const team = store.teams.find((t) => t.id === req.params.teamId);
  if (!team) return res.status(404).json({ error: "Tak\u0131m bulunamad\u0131." });
  const action = String(req.body?.action || "");
  const now = (/* @__PURE__ */ new Date()).toISOString();
  if (action === "set_status") {
    const status = req.body?.status;
    if (status === "approved" || status === "hold" || status === "proposed") {
      team.status = status;
      team.updated_at = now;
    } else {
      return res.status(400).json({ error: "Ge\xE7ersiz tak\u0131m durumu." });
    }
  } else if (action === "remove_member") {
    const studentId = String(req.body?.student_id || "");
    team.member_ids = team.member_ids.filter((id) => id !== studentId);
    delete team.roles[studentId];
    if (!store.unmatched_student_ids.includes(studentId)) {
      store.unmatched_student_ids.push(studentId);
    }
    team.updated_at = now;
  } else if (action === "add_member") {
    const studentId = String(req.body?.student_id || "");
    const role = String(req.body?.role || "Ara\u015Ft\u0131rma").trim();
    const student = store.students.find((s) => s.id === studentId);
    if (!student) return res.status(404).json({ error: "\xD6\u011Frenci bulunamad\u0131." });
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
  } else if (action === "rename") {
    const name = String(req.body?.team_name || "").trim();
    if (name) {
      team.team_name = name;
      team.updated_at = now;
    }
  } else {
    return res.status(400).json({ error: "Desteklenmeyen tak\u0131m i\u015Flemi." });
  }
  saveStore(store);
  const viewMode = req.body?.view === "anon" || req.body?.view === "local" ? req.body.view : "masked";
  res.json({ ok: true, ...buildTeamViews(viewMode) });
});
app.get("/api/teams/export", (req, res) => {
  const modeParam = String(req.query.mode || "masked");
  const mode = modeParam === "anon" || modeParam === "local" ? modeParam : "masked";
  const { teams, unmatched } = buildTeamViews(mode);
  const statusLabel = (s) => s === "approved" ? "Onayland\u0131" : s === "hold" ? "Beklemede" : "\xD6neri";
  const headers = mode === "local" ? [
    "Tak\u0131m Ad\u0131",
    "Durum",
    "Kategori",
    "Kademe",
    "Uyum %",
    "Anonim Kod",
    "Maskeli Ad",
    "Ger\xE7ek Ad",
    "Rol",
    "E-posta",
    "Telefon",
    "Kurum",
    "Gerek\xE7e"
  ] : [
    "Tak\u0131m Ad\u0131",
    "Durum",
    "Kategori",
    "Kademe",
    "Uyum %",
    "Anonim Kod",
    mode === "masked" ? "Maskeli Ad" : "Aday Kimli\u011Fi",
    "Rol",
    "Kurum Kodu",
    "Gerek\xE7e"
  ];
  const rows = [];
  for (const t of teams) {
    for (const m of t.members) {
      if (mode === "local") {
        rows.push([
          t.team_name,
          statusLabel(t.status),
          t.track,
          t.grade_band,
          t.shared_vision_score,
          m.anon_id,
          m.masked_name,
          m.real_name || "",
          m.assigned_role,
          m.email || "",
          m.phone || "",
          m.institution_name || m.institution_code,
          t.rationale
        ]);
      } else {
        rows.push([
          t.team_name,
          statusLabel(t.status),
          t.track,
          t.grade_band,
          t.shared_vision_score,
          m.anon_id,
          mode === "masked" ? m.masked_name : m.anon_id,
          m.assigned_role,
          m.institution_code,
          t.rationale
        ]);
      }
    }
  }
  for (const u of unmatched) {
    if (mode === "local") {
      rows.push([
        "A\xE7\u0131kta Kalan",
        "Beklemede",
        u.track,
        u.grade_band,
        "",
        u.anon_id,
        u.masked_name,
        u.real_name || "",
        u.role_preferences.join(" / "),
        "",
        "",
        u.institution_name || u.institution_code,
        "Hen\xFCz bir tak\u0131ma atanmad\u0131"
      ]);
    } else {
      rows.push([
        "A\xE7\u0131kta Kalan",
        "Beklemede",
        u.track,
        u.grade_band,
        "",
        u.anon_id,
        mode === "masked" ? u.masked_name : u.anon_id,
        u.role_preferences.join(" / "),
        u.institution_code,
        "Hen\xFCz bir tak\u0131ma atanmad\u0131"
      ]);
    }
  }
  const csv = buildUtf8BomCsv(headers, rows);
  const fileSuffix = mode === "local" ? "gercek-isimli" : mode === "masked" ? "maskeli" : "anonim";
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="takim-eslesmeleri-${fileSuffix}.csv"`
  );
  res.send(csv);
});
app.post("/api/data/clear-students", (req, res) => {
  const onlyDemo = Boolean(req.body?.onlyDemo);
  const store = getStore();
  if (onlyDemo) {
    const removedIds = new Set(store.students.filter((s) => s.is_demo).map((s) => s.id));
    store.students = store.students.filter((s) => !s.is_demo);
    store.teams = store.teams.map((t) => ({
      ...t,
      member_ids: t.member_ids.filter((id) => !removedIds.has(id))
    })).filter((t) => t.member_ids.length > 0);
    store.unmatched_student_ids = store.unmatched_student_ids.filter((id) => !removedIds.has(id));
    store.imported_files = store.imported_files.map((f) => {
      const nextIds = f.student_ids.filter((sid) => !removedIds.has(sid));
      return { ...f, student_ids: nextIds, count: nextIds.length };
    }).filter((f) => f.student_ids.length > 0);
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
app.post("/api/data/reset-rules", (_req, res) => {
  const store = getStore();
  store.rules = { ...DEFAULT_RULES };
  saveStore(store);
  res.json({ rules: store.rules });
});
app.use((err, _req, res, _next) => {
  if (err && err.message) {
    return res.status(400).json({ error: err.message });
  }
  res.status(500).json({ error: "Beklenmeyen sunucu hatas\u0131." });
});
async function startServer() {
  getStore();
  const distDir = path4.resolve(process.cwd(), "dist");
  const serveStatic = isProduction || fs3.existsSync(path4.join(distDir, "index.html"));
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else if (serveStatic) {
    app.use(express.static(distDir));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "API u\xE7 noktas\u0131 bulunamad\u0131." });
      }
      res.sendFile(path4.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    const provider = getActiveProvider();
    console.log(
      `[Tunga AI] Sunucu \xE7al\u0131\u015F\u0131yor: http://localhost:${PORT} (Mod: ${provider.providerLabel})`
    );
  });
}
startServer().catch((err) => {
  console.error("Sunucu ba\u015Flatma hatas\u0131:", err);
  process.exit(1);
});
