// server.ts
import "dotenv/config";
import crypto7 from "node:crypto";
import fs4 from "node:fs";
import path5 from "node:path";
import express from "express";
import multer from "multer";

// src/types.ts
var ALL_ROLES = ["Yaz\u0131l\u0131m", "Donan\u0131m", "Tasar\u0131m", "Ara\u015Ft\u0131rma", "Sunum"];
var ALL_GRADE_BANDS = ["Ortaokul", "Lise"];
var ALL_TRACKS = ["Teknofest", "B\u0130LSEM", "T\xDCB\u0130TAK"];
var DEMO_DATASET_ID = "__demo__";

// server/auth.ts
import crypto from "node:crypto";
var SESSION_TTL_MS = 12 * 60 * 60 * 1e3;
var ONLINE_WINDOW_MS = 90 * 1e3;
var sessions = /* @__PURE__ */ new Map();
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  if (!password || !storedHash || !storedHash.startsWith("scrypt:")) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexHash, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}
function timingSafeStringEqual(a, b) {
  const bufA = Buffer.from(a || "", "utf8");
  const bufB = Buffer.from(b || "", "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
function isStaffOnline(lastSeenAt, nowMs = Date.now()) {
  if (!lastSeenAt) return false;
  const ts = typeof lastSeenAt === "number" ? lastSeenAt : Date.parse(lastSeenAt);
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts <= ONLINE_WINDOW_MS;
}
function createSession(user) {
  const now = Date.now();
  const token = crypto.randomBytes(32).toString("hex");
  const info = {
    token,
    userId: user.id,
    username: user.username,
    displayName: user.display_name,
    role: user.role,
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
    lastSeenAt: now
  };
  sessions.set(token, info);
  return info;
}
function getSessionByToken(token) {
  if (!token) return null;
  const info = sessions.get(token);
  if (!info) return null;
  if (Date.now() > info.expiresAt) {
    sessions.delete(token);
    return null;
  }
  return info;
}
function touchSession(token) {
  const info = getSessionByToken(token);
  if (!info) return null;
  info.lastSeenAt = Date.now();
  return info;
}
function deleteSession(token) {
  if (token) sessions.delete(token);
}
function deleteSessionsForUser(userId) {
  for (const [token, info] of sessions.entries()) {
    if (info.userId === userId) {
      sessions.delete(token);
    }
  }
}
function getActiveOnlineUserIds(nowMs = Date.now()) {
  const online = /* @__PURE__ */ new Set();
  for (const [token, info] of sessions.entries()) {
    if (nowMs > info.expiresAt) {
      sessions.delete(token);
      continue;
    }
    if (nowMs - info.lastSeenAt <= ONLINE_WINDOW_MS) {
      online.add(info.userId);
    }
  }
  return online;
}
function clearAllSessions() {
  sessions.clear();
}
function normalizeTurkishName(name) {
  return String(name || "").replace(/\s+/g, " ").trim().toLocaleLowerCase("tr-TR");
}
function toPublicStaffUser(account, onlineIds) {
  const isOnline = (onlineIds ? onlineIds.has(account.id) : false) || isStaffOnline(account.last_seen_at);
  return {
    id: account.id,
    username: account.username,
    display_name: account.display_name,
    role: account.role,
    linked_student_id: account.linked_student_id,
    allowed_file_ids: Array.isArray(account.allowed_file_ids) ? account.allowed_file_ids : [],
    allow_all_files: Boolean(account.allow_all_files),
    created_at: account.created_at,
    updated_at: account.updated_at,
    last_seen_at: account.last_seen_at,
    is_online: isOnline
  };
}
function findMatchedStudentForUser(students, user) {
  if (user.role !== "student") return null;
  if (user.linked_student_id) {
    const byId = students.find((s) => s.id === user.linked_student_id);
    if (byId) return byId;
  }
  const targetDisplay = normalizeTurkishName(user.display_name);
  const targetUsername = normalizeTurkishName(user.username);
  return students.find((s) => {
    const real = normalizeTurkishName(s.private_vault.real_name);
    return real.length > 0 && (real === targetDisplay || real === targetUsername);
  }) || null;
}
function canUserAccessDataset(user, datasetId) {
  if (user.role === "student") return false;
  if (user.role === "admin" || user.allow_all_files) return true;
  return user.allowed_file_ids.includes(datasetId);
}
function buildStudentDatasetMap(importedFiles) {
  const map = /* @__PURE__ */ new Map();
  for (const f of importedFiles) {
    for (const sid of f.student_ids) {
      let set = map.get(sid);
      if (!set) {
        set = /* @__PURE__ */ new Set();
        map.set(sid, set);
      }
      set.add(f.id);
    }
  }
  return map;
}
function filterStudentsByAccess(students, importedFiles, user) {
  if (user.role === "student") {
    const selfStudent = findMatchedStudentForUser(students, user);
    return selfStudent ? [selfStudent] : [];
  }
  if (user.role === "admin" || user.allow_all_files) return students;
  const studentFileMap = buildStudentDatasetMap(importedFiles);
  return students.filter((s) => {
    const fileIds = studentFileMap.get(s.id);
    if (!fileIds || fileIds.size === 0) {
      return canUserAccessDataset(user, DEMO_DATASET_ID);
    }
    for (const fid of fileIds) {
      if (canUserAccessDataset(user, fid)) return true;
    }
    return false;
  });
}
function filterTeamsByAccess(teams, students, importedFiles, user) {
  if (user.role === "student") {
    const selfStudent = findMatchedStudentForUser(students, user);
    if (!selfStudent) return [];
    return teams.filter((t) => t.member_ids.includes(selfStudent.id));
  }
  if (user.role === "admin" || user.allow_all_files) return teams;
  const allowedIds = new Set(
    filterStudentsByAccess(students, importedFiles, user).map((s) => s.id)
  );
  return teams.filter((t) => t.member_ids.some((id) => allowedIds.has(id)));
}
function sortTeamsDescending(teams) {
  return [...teams].sort((a, b) => {
    const diff = (b.shared_vision_score || 0) - (a.shared_vision_score || 0);
    if (diff !== 0) return diff;
    return (a.team_name || "").localeCompare(b.team_name || "", "tr-TR");
  });
}

// server/assistantEngine.ts
import crypto3 from "node:crypto";
import { GoogleGenAI as GoogleGenAI2 } from "@google/genai";

// server/privacy.ts
import crypto2 from "node:crypto";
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
    const hex = crypto2.randomBytes(2).toString("hex").toUpperCase();
    const candidate = `CAND_${hex}`;
    if (!existing.has(candidate)) {
      existing.add(candidate);
      return candidate;
    }
  }
  const fallback = `CAND_${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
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
import path from "node:path";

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
    institution_codes: institutionCodes,
    staff: [],
    chat_sessions: [],
    generated_docs: []
  };
}

// server/store.ts
var PROJECT_ROOT = path.resolve(process.cwd());
var DATA_DIR = path.join(PROJECT_ROOT, "data");
var STORE_PATH = path.join(DATA_DIR, "store.json");
var LOCAL_CONFIG_PATH = path.join(PROJECT_ROOT, ".local-config.json");
function ensureInsideRoot(targetPath, baseDir) {
  const resolved = path.resolve(targetPath);
  const resolvedBase = path.resolve(baseDir);
  if (resolved !== resolvedBase && !resolved.startsWith(resolvedBase + path.sep)) {
    throw new Error("Ge\xE7ersiz dosya yolu.");
  }
  return resolved;
}
function atomicWriteJson(filePath, data) {
  const safePath = ensureInsideRoot(filePath, PROJECT_ROOT);
  const dir = path.dirname(safePath);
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
      institution_codes: parsed.institution_codes || {},
      staff: Array.isArray(parsed.staff) ? parsed.staff : [],
      chat_sessions: Array.isArray(parsed.chat_sessions) ? parsed.chat_sessions : [],
      generated_docs: Array.isArray(parsed.generated_docs) ? parsed.generated_docs : [],
      admin_username: typeof parsed.admin_username === "string" ? parsed.admin_username : void 0,
      admin_credential_hash: typeof parsed.admin_credential_hash === "string" ? parsed.admin_credential_hash : void 0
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
function replaceStore(nextStore) {
  const normalized = {
    version: nextStore.version || 1,
    students: Array.isArray(nextStore.students) ? nextStore.students : [],
    imported_files: Array.isArray(nextStore.imported_files) ? nextStore.imported_files : [],
    regulations: Array.isArray(nextStore.regulations) ? nextStore.regulations : [],
    rules: { ...DEFAULT_RULES, ...nextStore.rules || {} },
    teams: Array.isArray(nextStore.teams) ? nextStore.teams : [],
    unmatched_student_ids: Array.isArray(nextStore.unmatched_student_ids) ? nextStore.unmatched_student_ids : [],
    jobs: Array.isArray(nextStore.jobs) ? nextStore.jobs : [],
    institution_codes: nextStore.institution_codes || {},
    staff: Array.isArray(nextStore.staff) ? nextStore.staff : [],
    chat_sessions: Array.isArray(nextStore.chat_sessions) ? nextStore.chat_sessions : [],
    generated_docs: Array.isArray(nextStore.generated_docs) ? nextStore.generated_docs : [],
    admin_username: typeof nextStore.admin_username === "string" ? nextStore.admin_username : void 0,
    admin_credential_hash: typeof nextStore.admin_credential_hash === "string" ? nextStore.admin_credential_hash : void 0
  };
  saveStore(normalized);
  return normalized;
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
import { GoogleGenAI } from "@google/genai";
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

// server/pdfGenerator.ts
import fs2 from "node:fs";
import path2 from "node:path";
import PDFDocument from "pdfkit";
function resolveFontPaths() {
  const candidates = [
    {
      regular: path2.resolve(process.cwd(), "server/fonts/DejaVuSans.ttf"),
      bold: path2.resolve(process.cwd(), "server/fonts/DejaVuSans-Bold.ttf")
    },
    {
      regular: "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
      bold: "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
    }
  ];
  for (const c of candidates) {
    if (fs2.existsSync(c.regular)) {
      return {
        regular: c.regular,
        bold: fs2.existsSync(c.bold) ? c.bold : c.regular
      };
    }
  }
  return { regular: null, bold: null };
}
function sanitizePdfFilename(name) {
  const trMap = {
    \u00E7: "c",
    \u00C7: "C",
    \u011F: "g",
    \u011E: "G",
    \u0131: "i",
    \u0130: "I",
    \u00F6: "o",
    \u00D6: "O",
    \u015F: "s",
    \u015E: "S",
    \u00FC: "u",
    \u00DC: "U"
  };
  const replaced = String(name || "tunga-rapor").split("").map((ch) => trMap[ch] || ch).join("");
  const cleaned = replaced.toLowerCase().replace(/\.pdf$/i, "").replace(/[^a-z0-9\-_]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 72);
  return `${cleaned || "tunga-rapor"}.pdf`;
}
async function generateDocumentPdfBuffer(docData) {
  const fonts = resolveFontPaths();
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 52, bottom: 52, left: 52, right: 52 },
      info: {
        Title: docData.title,
        Author: "Tunga AI",
        Subject: docData.doc_type
      }
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    if (fonts.regular) {
      doc.registerFont("TungaRegular", fonts.regular);
      doc.registerFont("TungaBold", fonts.bold || fonts.regular);
    }
    const regularFont = fonts.regular ? "TungaRegular" : "Helvetica";
    const boldFont = fonts.bold ? "TungaBold" : "Helvetica-Bold";
    doc.font(boldFont).fontSize(9.5).fillColor("#0F766E").text(`TUNGA AI  \xB7  ${(docData.doc_type || "PROJE RAPORU").toLocaleUpperCase("tr-TR")}`, {
      align: "left"
    });
    doc.moveDown(0.35);
    doc.font(boldFont).fontSize(19).fillColor("#0F172A").text(docData.title || "Proje Raporu");
    if (docData.subtitle || docData.competition_name) {
      doc.moveDown(0.25);
      doc.font(regularFont).fontSize(10.5).fillColor("#475569").text(
        [docData.competition_name, docData.subtitle].filter(Boolean).join("  \xB7  ")
      );
    }
    doc.moveDown(0.45);
    const ruleY = doc.y;
    doc.strokeColor("#CBD5E1").lineWidth(1).moveTo(52, ruleY).lineTo(543, ruleY).stroke();
    doc.moveDown(0.8);
    for (const sec of docData.sections || []) {
      if (doc.y > 700) {
        doc.addPage();
      }
      doc.font(boldFont).fontSize(12.5).fillColor("#0F766E").text(sec.heading || "B\xF6l\xFCm");
      doc.moveDown(0.25);
      if (sec.body && sec.body.trim()) {
        doc.font(regularFont).fontSize(10.2).fillColor("#1E293B").text(sec.body.trim(), {
          lineGap: 3.5,
          align: "left"
        });
        doc.moveDown(0.35);
      }
      if (Array.isArray(sec.bullets) && sec.bullets.length > 0) {
        for (const bullet of sec.bullets) {
          const text = String(bullet || "").trim();
          if (!text) continue;
          if (doc.y > 745) {
            doc.addPage();
          }
          doc.font(regularFont).fontSize(10).fillColor("#334155").text(`\u2022  ${text}`, {
            indent: 10,
            lineGap: 2.5
          });
        }
        doc.moveDown(0.4);
      }
      doc.moveDown(0.45);
    }
    doc.moveDown(0.5);
    doc.font(regularFont).fontSize(8.5).fillColor("#64748B").text(
      `Olu\u015Fturulma Tarihi: ${new Date(docData.created_at || Date.now()).toLocaleDateString("tr-TR")}  \xB7  Tunga AI Proje Y\xF6netim Platformu`,
      { align: "right" }
    );
    doc.end();
  });
}
function buildRoadmapDocument(team, roadmap, userId) {
  const sections = [
    {
      heading: "1. Proje K\xFCnyesi ve \xD6zet",
      body: [
        team.project_title ? `Proje Ba\u015Fl\u0131\u011F\u0131: ${team.project_title}` : "",
        team.project_topic ? `Proje Konusu: ${team.project_topic}` : "",
        team.project_purpose ? `Proje Amac\u0131: ${team.project_purpose}` : "",
        `Tak\u0131m \xDCyeleri: ${team.members.map((m) => `${m.display_name || m.anon_id} (${m.assigned_role})`).join(", ")}`,
        roadmap.summary
      ].filter(Boolean).join("\n\n")
    },
    {
      heading: `2. Ba\u015Fvuru Format\u0131: ${roadmap.format_overview.document_type}`,
      body: "Yar\u0131\u015Fma / konferans de\u011Ferlendirme a\u011F\u0131rl\u0131klar\u0131 ve dikkat edilecek temel kurallar:",
      bullets: [
        ...roadmap.format_overview.evaluation_criteria.map(
          (c) => `${c.criterion} (${c.weight}): ${c.tip}`
        ),
        ...roadmap.format_overview.disqualification_warnings.map((w) => `Uyar\u0131: ${w}`)
      ]
    },
    {
      heading: "3. A\u015Famal\u0131 Tak\u0131m Yol Haritas\u0131",
      body: "Tak\u0131m\u0131n ba\u015Flang\u0131\xE7tan teslim a\u015Famas\u0131na kadar izleyece\u011Fi haftal\u0131k \xE7al\u0131\u015Fma plan\u0131:",
      bullets: roadmap.phases.map(
        (p) => `${p.order}. ${p.title} (${p.duration}) \u2014 ${p.goal} [\xC7\u0131kt\u0131lar: ${p.deliverables.join(", ")}]`
      )
    },
    {
      heading: "4. Ki\u015Fi Bazl\u0131 S\u0131ral\u0131 G\xF6rev ve Ara\u015Ft\u0131rma Plan\u0131",
      body: "Her ekip \xFCyesinin s\u0131ras\u0131yla y\xFCr\xFCtece\u011Fi ara\u015Ft\u0131rma ve teslim sorumluluklar\u0131:",
      bullets: roadmap.member_tasks.flatMap((mt) => {
        const live = team.members.find((m) => m.student_id === mt.student_id);
        const name = live?.display_name || mt.display_name;
        return mt.steps.map(
          (s) => `${name} (${mt.role}) \xB7 Ad\u0131m ${s.order} (${s.duration}): ${s.action} | Ara\u015Ft\u0131rma: ${s.research_topic} | Teslim: ${s.deliverable}`
        );
      })
    },
    ...roadmap.pre_evaluation_template.map((sec) => ({
      heading: `\u015Eablon \u2014 ${sec.section}`,
      body: `${sec.limit_note ? `[${sec.limit_note}] ` : ""}${sec.guidance}

Taslak Ba\u015Flang\u0131\xE7 Metni:
${sec.starter_text}`,
      bullets: sec.checklist
    }))
  ];
  const title = team.project_title || `${team.team_name} \u2014 ${roadmap.competition_name} Raporu`;
  return {
    id: `doc_rm_${team.id}`,
    user_id: userId,
    title,
    subtitle: `${team.team_name} \xB7 ${team.grade_band}`,
    file_name: sanitizePdfFilename(`${team.team_name}-${roadmap.competition_name}-rapor`),
    doc_type: roadmap.format_overview.document_type || "\xD6n De\u011Ferlendirme \u015Eablonu",
    team_id: team.id,
    competition_name: roadmap.competition_name,
    sections,
    created_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}

// server/assistantEngine.ts
var ALLOWED_PROPOSAL_TYPES = /* @__PURE__ */ new Set([
  "rename_team",
  "set_team_status",
  "add_member",
  "remove_member",
  "change_member_role",
  "update_rationale",
  "update_competition_name",
  "update_roadmap_phase",
  "update_member_task",
  "update_project_details",
  "regenerate_roadmap"
]);
function applyEditProposal(store, proposal, permittedTeamIds, permittedStudentIds, userRole = "admin") {
  if (userRole === "student") {
    return {
      ok: false,
      error: "\xD6\u011Frenci hesaplar\u0131 resmi tak\u0131m yap\u0131s\u0131n\u0131 veya yol haritas\u0131n\u0131 do\u011Frudan de\u011Fi\u015Ftiremez."
    };
  }
  if (!proposal || !ALLOWED_PROPOSAL_TYPES.has(proposal.type)) {
    return {
      ok: false,
      error: "Bu de\u011Fi\u015Fiklik t\xFCr\xFC desteklenmiyor. Ham \xF6\u011Frenci verileri g\xFCvenlik gere\u011Fi salt okunurdur."
    };
  }
  const team = store.teams.find((t) => t.id === proposal.team_id);
  if (!team) {
    return { ok: false, error: "Hedef tak\u0131m bulunamad\u0131." };
  }
  if (!permittedTeamIds.has(team.id)) {
    return { ok: false, error: "Bu tak\u0131m \xFCzerinde d\xFCzenleme yetkiniz yok." };
  }
  const previousTeamSnapshot = JSON.parse(JSON.stringify(team));
  const payload = proposal.payload || {};
  const now = (/* @__PURE__ */ new Date()).toISOString();
  switch (proposal.type) {
    case "rename_team": {
      const nextName = String(payload.team_name || proposal.after_value || "").trim().slice(0, 120);
      if (!nextName) return { ok: false, error: "Yeni tak\u0131m ad\u0131 bo\u015F olamaz." };
      team.team_name = nextName;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "set_team_status": {
      const status = String(payload.status || "").trim();
      if (status !== "approved" && status !== "hold" && status !== "proposed") {
        return { ok: false, error: "Ge\xE7ersiz tak\u0131m durumu." };
      }
      team.status = status;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "add_member": {
      const studentId = String(payload.student_id || "").trim();
      const role = String(payload.role || "Ara\u015Ft\u0131rma").trim().slice(0, 60) || "Ara\u015Ft\u0131rma";
      const student = store.students.find((s) => s.id === studentId);
      if (!student) return { ok: false, error: "Eklenecek \xF6\u011Frenci bulunamad\u0131." };
      if (!permittedStudentIds.has(student.id)) {
        return { ok: false, error: "Bu \xF6\u011Frenci kayd\u0131na eri\u015Fim yetkiniz yok." };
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
    case "remove_member": {
      const studentId = String(payload.student_id || "").trim();
      if (!team.member_ids.includes(studentId)) {
        return { ok: false, error: "\xD6\u011Frenci bu tak\u0131mda bulunmuyor." };
      }
      team.member_ids = team.member_ids.filter((id) => id !== studentId);
      delete team.roles[studentId];
      if (!store.unmatched_student_ids.includes(studentId)) {
        store.unmatched_student_ids.push(studentId);
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "change_member_role": {
      const studentId = String(payload.student_id || "").trim();
      const role = String(payload.role || "").trim().slice(0, 60);
      if (!role) return { ok: false, error: "Yeni rol bo\u015F olamaz." };
      if (!team.member_ids.includes(studentId)) {
        return { ok: false, error: "Belirtilen \xF6\u011Frenci bu tak\u0131mda de\u011Fil." };
      }
      team.roles[studentId] = role;
      if (team.roadmap) {
        const mt = team.roadmap.member_tasks.find((m) => m.student_id === studentId);
        if (mt) mt.role = role;
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "update_rationale": {
      const text = String(payload.rationale || proposal.after_value || "").trim().slice(0, 2e3);
      if (!text) return { ok: false, error: "Gerek\xE7e metni bo\u015F olamaz." };
      team.rationale = text;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "update_competition_name": {
      const compName = String(payload.competition_name || proposal.after_value || "").trim().slice(0, 140);
      if (!compName) return { ok: false, error: "Yar\u0131\u015Fma ad\u0131 bo\u015F olamaz." };
      if (!team.roadmap) {
        return { ok: false, error: "Bu tak\u0131m i\xE7in hen\xFCz olu\u015Fturulmu\u015F yol haritas\u0131 yok." };
      }
      team.roadmap.competition_name = compName;
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "update_roadmap_phase": {
      if (!team.roadmap) {
        return { ok: false, error: "Bu tak\u0131m i\xE7in hen\xFCz olu\u015Fturulmu\u015F yol haritas\u0131 yok." };
      }
      const order = Number(payload.phase_order) || 1;
      const phase = team.roadmap.phases.find((p) => p.order === order) || team.roadmap.phases[0];
      if (!phase) return { ok: false, error: "\u0130lgili yol haritas\u0131 a\u015Famas\u0131 bulunamad\u0131." };
      if (payload.title) phase.title = String(payload.title).trim().slice(0, 140);
      if (payload.duration) phase.duration = String(payload.duration).trim().slice(0, 80);
      if (payload.goal) phase.goal = String(payload.goal).trim().slice(0, 600);
      if (Array.isArray(payload.deliverables)) {
        phase.deliverables = payload.deliverables.map((d) => String(d).trim()).filter(Boolean).slice(0, 8);
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "update_member_task": {
      if (!team.roadmap) {
        return { ok: false, error: "Bu tak\u0131m i\xE7in hen\xFCz olu\u015Fturulmu\u015F yol haritas\u0131 yok." };
      }
      const studentId = String(payload.student_id || "").trim();
      const memberTask = team.roadmap.member_tasks.find((m) => m.student_id === studentId) || team.roadmap.member_tasks.find((m) => m.anon_id === String(payload.anon_id || "").trim());
      if (!memberTask) return { ok: false, error: "\u0130lgili \xF6\u011Frencinin g\xF6rev listesi bulunamad\u0131." };
      const stepOrder = Number(payload.step_order) || 1;
      const existingStep = memberTask.steps.find((s) => s.order === stepOrder);
      const nextStep = {
        order: stepOrder,
        action: String(payload.action || existingStep?.action || "").trim().slice(0, 500),
        research_topic: String(payload.research_topic || existingStep?.research_topic || "").trim().slice(0, 400),
        deliverable: String(payload.deliverable || existingStep?.deliverable || "").trim().slice(0, 300),
        duration: String(payload.duration || existingStep?.duration || "1. Hafta").trim().slice(0, 80)
      };
      if (existingStep) {
        Object.assign(existingStep, nextStep);
      } else {
        memberTask.steps.push(nextStep);
      }
      team.updated_at = now;
      return { ok: true, team, previousTeamSnapshot };
    }
    case "update_project_details": {
      if (typeof payload.team_name === "string" && payload.team_name.trim()) {
        team.team_name = payload.team_name.trim().slice(0, 120);
      }
      if (typeof payload.project_title === "string") {
        team.project_title = payload.project_title.trim().slice(0, 180);
      }
      if (typeof payload.project_purpose === "string") {
        team.project_purpose = payload.project_purpose.trim().slice(0, 800);
      }
      if (typeof payload.project_topic === "string") {
        team.project_topic = payload.project_topic.trim().slice(0, 300);
      }
      if (typeof payload.rationale === "string" && payload.rationale.trim()) {
        team.rationale = payload.rationale.trim().slice(0, 1500);
      }
      team.updated_at = now;
      const regen = Boolean(payload.regenerate_roadmap);
      return {
        ok: true,
        team,
        previousTeamSnapshot,
        shouldRegenerateRoadmap: regen,
        competitionNameOverride: typeof payload.competition_name === "string" && payload.competition_name.trim() ? payload.competition_name.trim() : team.roadmap?.competition_name || team.track,
        customNotesOverride: typeof payload.custom_notes === "string" ? payload.custom_notes.trim() : void 0
      };
    }
    case "regenerate_roadmap": {
      team.updated_at = now;
      return {
        ok: true,
        team,
        previousTeamSnapshot,
        shouldRegenerateRoadmap: true,
        competitionNameOverride: typeof payload.competition_name === "string" && payload.competition_name.trim() ? payload.competition_name.trim() : team.roadmap?.competition_name || team.track,
        customNotesOverride: typeof payload.custom_notes === "string" ? payload.custom_notes.trim() : void 0
      };
    }
  }
}
function extractJsonObject(text) {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) return null;
  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
  } catch {
    return null;
  }
}
function wantsPdfDocument(message) {
  const lower = message.toLocaleLowerCase("tr-TR");
  return /\bpdf\b/i.test(lower) || lower.includes("dosya olu\u015Ftur") || lower.includes("rapor olu\u015Ftur") || lower.includes("\u015Fablona g\xF6re yaz") || lower.includes("\xF6n de\u011Ferlendirme raporu");
}
function buildGeneratedDocFromDraft(params) {
  const rawSections = Array.isArray(params.draft.sections) ? params.draft.sections : [];
  const sections = rawSections.filter((s) => s && typeof s === "object").slice(0, 12).map((s) => {
    const obj = s;
    return {
      heading: String(obj.heading || "B\xF6l\xFCm").slice(0, 140),
      body: String(obj.body || "").slice(0, 4e3),
      bullets: Array.isArray(obj.bullets) ? obj.bullets.map((b) => String(b).slice(0, 400)).filter(Boolean).slice(0, 12) : void 0
    };
  });
  const title = String(params.draft.title || "\xD6n De\u011Ferlendirme Raporu").slice(0, 160);
  const teamIdRaw = typeof params.draft.team_id === "string" ? params.draft.team_id.trim() : void 0;
  const validTeam = teamIdRaw ? params.permittedTeams.find((t) => t.id === teamIdRaw) : void 0;
  return {
    id: `doc_${crypto3.randomBytes(5).toString("hex")}`,
    user_id: params.userId,
    title,
    subtitle: params.draft.subtitle ? String(params.draft.subtitle).slice(0, 160) : validTeam?.team_name,
    file_name: sanitizePdfFilename(String(params.draft.file_name || title)),
    doc_type: String(params.draft.doc_type || "\xD6n De\u011Ferlendirme Raporu").slice(0, 80),
    team_id: validTeam?.id,
    competition_name: params.draft.competition_name ? String(params.draft.competition_name).slice(0, 120) : validTeam?.roadmap?.competition_name || validTeam?.track,
    sections: sections.length > 0 ? sections : [
      {
        heading: "1. Proje \xD6zeti",
        body: String(params.draft.body || params.draft.summary || title).slice(0, 4e3)
      }
    ],
    created_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function chatWithAssistant(params) {
  const local = readLocalStrataConfig();
  const isLocalStrata = Boolean(local && local.enabled && local.baseUrl && local.apiKey);
  const useUnmaskedLocal = isLocalStrata && Boolean(local?.sendUnmasked);
  const isStudent = params.user.role === "student";
  const studentSummary = params.permittedStudents.slice(0, 60).map((s) => ({
    student_id: s.id,
    anon_id: s.filter_payload.anon_id,
    display_name: useUnmaskedLocal ? s.private_vault.real_name : maskTurkishName(s.private_vault.real_name),
    grade_band: s.filter_payload.grade_band,
    track: s.filter_payload.track,
    roles: s.filter_payload.role_preferences,
    skills: s.filter_payload.skills.slice(0, 6),
    weekly_hours: s.filter_payload.weekly_hours
  }));
  const teamSummary = params.permittedTeams.slice(0, 40).map((t) => ({
    team_id: t.id,
    team_name: t.team_name,
    project_title: t.project_title || "",
    project_purpose: t.project_purpose || "",
    project_topic: t.project_topic || "",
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
        display_name: stu ? useUnmaskedLocal ? stu.private_vault.real_name : maskTurkishName(stu.private_vault.real_name) : mid,
        role: t.roles[mid] || "\xDCye"
      };
    }),
    roadmap: t.roadmap ? {
      competition_name: t.roadmap.competition_name,
      document_type: t.roadmap.format_overview.document_type,
      phases: t.roadmap.phases.map((p) => ({
        order: p.order,
        title: p.title,
        duration: p.duration,
        goal: p.goal.slice(0, 120)
      }))
    } : null
  }));
  const roleLabel = params.user.role === "admin" ? "Y\xF6netici" : isStudent ? "\xD6\u011Frenci" : "\u0130dari Personel / \xD6\u011Fretmen";
  const systemPrompt = `Sen "Tunga AI Asistan"s\u0131n \u2014 \xF6\u011Fretmenler, idareciler ve \xF6\u011Frenciler i\xE7in s\u0131cak, net, pratik T\xFCrk\xE7e konu\u015Fan bir proje dan\u0131\u015Fman\u0131 ve yard\u0131mc\u0131 chatbotsun.
Normal sohbet sorular\u0131n\u0131 (pedagoji, proje fikirleri, yar\u0131\u015Fma \xF6nerileri, rapor yaz\u0131m\u0131, genel sorular) rahat\xE7a yan\u0131tla.

KULLANICI: ${params.user.display_name} (${roleLabel})
ER\u0130\u015E\u0130M \u0130ZN\u0130 OLAN \xD6\u011ERENC\u0130LER (${studentSummary.length}):
${JSON.stringify(studentSummary)}

ER\u0130\u015E\u0130M \u0130ZN\u0130 OLAN TAKIMLAR (${teamSummary.length}):
${JSON.stringify(teamSummary)}

AKT\u0130F KURALLAR: min ${params.rules.min_team_size}, max ${params.rules.max_team_size} ki\u015Fi; ayn\u0131 kademe=${params.rules.same_grade_band}; tamamlay\u0131c\u0131 rol=${params.rules.require_complementary_roles}.

KES\u0130N G\xDCVENL\u0130K KURALLARI:
- Ham \xF6\u011Frenci verilerini (\xF6\u011Frencinin ad\u0131, e-postas\u0131, telefonu, okulu, ekledi\u011Fi ham dosya kay\u0131tlar\u0131) DE\u011E\u0130\u015ET\u0130REMEZS\u0130N. Kullan\u0131c\u0131 ham \xF6\u011Frenci bilgisini de\u011Fi\u015Ftirmeni isterse "proposal": null d\xF6nd\xFCr.
${isStudent ? '- Kullan\u0131c\u0131 \xD6\u011ERENC\u0130 rol\xFCnde oldu\u011Fu i\xE7in tak\u0131m kadrosu/onay/proje d\xFCzenleme \xF6nerisi ("proposal") \xDCRETME; "proposal" daima null olsun. Sadece \xF6\u011Frencinin kendi tak\u0131m\u0131 ve projesi hakk\u0131nda rehberlik ver ve isterse PDF raporu tasla\u011F\u0131 ("document_draft") \xFCret.' : '- De\u011Fi\u015Fiklikleri asla kendili\u011Finden uygulam\u0131\u015F gibi konu\u015Fma; kullan\u0131c\u0131ya "A\u015Fa\u011F\u0131daki onay kutusundan kabul edebilir, reddedebilir veya revize isteyebilirsiniz." de.'}

${isStudent ? "" : `DESTEKLENEN "proposal.type" DE\u011EERLER\u0130:
- "rename_team": payload { "team_name": "Yeni Ad" }
- "set_team_status": payload { "status": "approved" | "hold" | "proposed" }
- "add_member": payload { "student_id": "...", "role": "Yaz\u0131l\u0131m|Donan\u0131m|Tasar\u0131m|Ara\u015Ft\u0131rma|Sunum" }
- "remove_member": payload { "student_id": "..." }
- "change_member_role": payload { "student_id": "...", "role": "..." }
- "update_rationale": payload { "rationale": "..." }
- "update_competition_name": payload { "competition_name": "..." }
- "update_roadmap_phase": payload { "phase_order": 1, "title": "...", "duration": "...", "goal": "..." }
- "update_member_task": payload { "student_id": "...", "step_order": 1, "action": "...", "research_topic": "...", "deliverable": "...", "duration": "..." }
- "update_project_details": Projenin ba\u015Fl\u0131\u011F\u0131n\u0131, amac\u0131n\u0131, konusunu g\xFCnceller ve istenirse yol haritas\u0131n\u0131 yeniden olu\u015Fturur!
  payload: { "team_name"?: "...", "project_title"?: "...", "project_purpose"?: "...", "project_topic"?: "...", "regenerate_roadmap": true/false, "competition_name"?: "..." }
- "regenerate_roadmap": Onaylanan tak\u0131m\u0131n yol haritas\u0131n\u0131 yeni konu/yar\u0131\u015Fmaya g\xF6re yeniden olu\u015Fturur.
  payload: { "competition_name"?: "...", "custom_notes"?: "..." }`}

PDF DOSYASI OLU\u015ETURMA ("document_draft"):
Kullan\u0131c\u0131 \xF6n de\u011Ferlendirme raporu, proje \xF6zeti, yol haritas\u0131 veya herhangi bir belgeyi **PDF olarak** olu\u015Fturman\u0131 isterse JSON i\xE7inde "document_draft" alan\u0131n\u0131 doldur:
"document_draft": null veya {
  "title": "Rapor Ba\u015Fl\u0131\u011F\u0131",
  "subtitle": "Tak\u0131m veya Alt Ba\u015Fl\u0131k",
  "file_name": "on-degerlendirme-raporu.pdf",
  "doc_type": "Teknofest \xD6TR / T\xDCB\u0130TAK 2204-A / Proje Raporu",
  "team_id": "varsa ilgili tak\u0131m id",
  "competition_name": "ilgili yar\u0131\u015Fma ad\u0131",
  "sections": [
    { "heading": "1. Proje \xD6zeti", "body": "Detayl\u0131 ve formata uygun T\xFCrk\xE7e metin...", "bullets": ["iste\u011Fe ba\u011Fl\u0131 madde 1", "madde 2"] }
  ]
}

${params.reviseContext ? `KULLANICI BU \xD6NER\u0130Y\u0130 REV\u0130ZE ETMEN\u0130 \u0130ST\u0130YOR: ${JSON.stringify(params.reviseContext)}` : ""}

YANIT FORMATI (YALNIZCA GE\xC7ERL\u0130 JSON):
{
  "reply": "Kullan\u0131c\u0131ya g\xF6sterilecek s\u0131cak ve net T\xFCrk\xE7e yan\u0131t",
  "proposal": null veya {
    "type": "desteklenen_tur",
    "summary": "Tek c\xFCmlelik net de\u011Fi\u015Fiklik \xF6zeti",
    "team_id": "tak\u0131m id",
    "team_name": "tak\u0131m ad\u0131",
    "field_label": "De\u011Fi\u015Fecek alan (\xF6r. Proje Konusu & Yol Haritas\u0131)",
    "before_value": "\xD6nceki k\u0131sa de\u011Fer",
    "after_value": "Yeni k\u0131sa de\u011Fer",
    "rationale": "K\u0131sa gerek\xE7e",
    "payload": { ... }
  },
  "document_draft": null veya { ... }
}`;
  const safeHistory = params.history.slice(-8).map((m) => `${m.role === "user" ? "Kullan\u0131c\u0131" : "Asistan"}: ${m.content.slice(0, 600)}`).join("\n");
  const userContent = `${safeHistory ? `\xD6NCEK\u0130 KONU\u015EMA:
${safeHistory}

` : ""}KULLANICI MESAJI:
${useUnmaskedLocal ? params.message : scrubPII(params.message).cleaned}`;
  let rawText = "";
  let provider = "Yerel Yan\u0131t";
  if (isLocalStrata && local) {
    const baseUrl = validateStrataBaseUrl(local.baseUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12e4);
    try {
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${local.apiKey}`
        },
        body: JSON.stringify({
          model: local.model || "default",
          temperature: 0.35,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userContent }
          ]
        }),
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`Strata HTTP ${res.status}`);
      }
      const data = await res.json();
      rawText = data?.choices?.[0]?.message?.content?.trim() || "";
      provider = `Strata (${local.model || "yerel"})`;
    } finally {
      clearTimeout(timeout);
    }
  } else if (process.env.GEMINI_API_KEY?.trim()) {
    const ai = new GoogleGenAI2({
      apiKey: process.env.GEMINI_API_KEY.trim(),
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      system_instruction: systemPrompt,
      input: userContent,
      store: false,
      generation_config: { thinking_level: "low" }
    });
    rawText = interaction.output_text?.trim() || "";
    provider = "Gemini (\xD6nizleme)";
  } else {
    throw new Error("Aktif yapay zeka ba\u011Flant\u0131s\u0131 bulunamad\u0131. Y\xF6netici panelinden ba\u011Flant\u0131y\u0131 kontrol edin.");
  }
  const parsed = extractJsonObject(rawText);
  if (!parsed) {
    const fallbackDoc = wantsPdfDocument(params.message) && rawText ? buildGeneratedDocFromDraft({
      draft: {
        title: "Tunga AI Proje Raporu",
        doc_type: "Proje Raporu",
        sections: [{ heading: "Haz\u0131rlanan Rapor \u0130\xE7eri\u011Fi", body: rawText }]
      },
      userId: params.user.id,
      permittedTeams: params.permittedTeams
    }) : null;
    return {
      reply: rawText || "Yan\u0131t al\u0131namad\u0131, l\xFCtfen sorunuzu tekrar yazar m\u0131s\u0131n\u0131z?",
      proposal: null,
      document: fallbackDoc,
      provider
    };
  }
  const reply = String(parsed.reply || "").trim() || rawText;
  let proposal = null;
  if (!isStudent && parsed.proposal && typeof parsed.proposal === "object") {
    const p = parsed.proposal;
    const type = String(p.type || "");
    const teamId = String(p.team_id || "").trim();
    const targetTeam = params.permittedTeams.find((t) => t.id === teamId);
    if (ALLOWED_PROPOSAL_TYPES.has(type) && targetTeam) {
      proposal = {
        id: `prop_${crypto3.randomBytes(4).toString("hex")}`,
        type,
        summary: String(p.summary || "Tak\u0131m g\xFCncellemesi \xF6nerisi").slice(0, 220),
        team_id: targetTeam.id,
        team_name: String(p.team_name || targetTeam.team_name).slice(0, 120),
        field_label: String(p.field_label || "Tak\u0131m Bilgisi").slice(0, 80),
        before_value: String(p.before_value || "-").slice(0, 200),
        after_value: String(p.after_value || "-").slice(0, 240),
        rationale: String(p.rationale || "").slice(0, 300),
        payload: p.payload && typeof p.payload === "object" ? p.payload : {}
      };
    }
  }
  let document = null;
  if (parsed.document_draft && typeof parsed.document_draft === "object") {
    document = buildGeneratedDocFromDraft({
      draft: parsed.document_draft,
      userId: params.user.id,
      permittedTeams: params.permittedTeams
    });
  } else if (wantsPdfDocument(params.message) && reply) {
    const firstTeam = params.permittedTeams[0];
    document = buildGeneratedDocFromDraft({
      draft: {
        title: firstTeam?.project_title || `${firstTeam?.team_name || "Proje"} \xD6n De\u011Ferlendirme Raporu`,
        doc_type: firstTeam?.roadmap?.format_overview.document_type || "\xD6n De\u011Ferlendirme Raporu",
        team_id: firstTeam?.id,
        competition_name: firstTeam?.roadmap?.competition_name || firstTeam?.track,
        sections: [{ heading: "Haz\u0131rlanan Rapor \u0130\xE7eri\u011Fi", body: reply }]
      },
      userId: params.user.id,
      permittedTeams: params.permittedTeams
    });
  }
  return { reply, proposal, document, provider };
}

// server/documentParser.ts
import path3 from "node:path";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
var ALLOWED_DOC_EXTS = /* @__PURE__ */ new Set([".pdf", ".docx", ".txt", ".md"]);
async function extractTextFromDocument(buffer, originalName) {
  const safeName = path3.basename(originalName || "belge.txt");
  const ext = path3.extname(safeName).toLowerCase();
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
import crypto4 from "node:crypto";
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
  const jobId = `job_${crypto4.randomBytes(4).toString("hex")}`;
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
          id: `team_${crypto4.randomBytes(4).toString("hex")}`,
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

// server/roadmapEngine.ts
import { GoogleGenAI as GoogleGenAI3 } from "@google/genai";
function sanitizeCompetitionQuery(competitionName, category) {
  const scrubbedName = scrubPII(String(competitionName || "")).cleaned.replace(/\[(?:EPOSTA|TEL|NO|HESAP|LINK|İSİM|KURUM)\]/g, "").replace(/\b\d{5,}\b/g, "").replace(/[^\p{L}\p{N}\s\-+./()&]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  const scrubbedCat = scrubPII(String(category || "")).cleaned.replace(/\[(?:EPOSTA|TEL|NO|HESAP|LINK|İSİM|KURUM)\]/g, "").replace(/\b\d{5,}\b/g, "").replace(/[^\p{L}\p{N}\s\-+./()&]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const cleanName = scrubbedName || "Teknofest";
  const cleanCategory = scrubbedCat || "Proje Yar\u0131\u015Fmas\u0131";
  const query = `${cleanName} ${cleanCategory} resmi rapor \u015Fablonu de\u011Ferlendirme kriterleri \u015Fartname format`;
  return { query, cleanName, cleanCategory };
}
function isSafeHttpUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
function extractJsonObject2(text) {
  const trimmed = text.trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Model ge\xE7erli JSON format\u0131nda yol haritas\u0131 d\xF6nd\xFCrmedi.");
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}
async function lookupCompetitionFormatFromWeb(cleanName, cleanCategory) {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (!geminiKey) {
    return {
      notes: "",
      sources: [],
      webGrounded: false
    };
  }
  try {
    const ai = new GoogleGenAI3({
      apiKey: geminiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } }
    });
    const interaction = await ai.interactions.create({
      model: "gemini-helium",
      input: `A\u015Fa\u011F\u0131daki yar\u0131\u015Fma veya konferans\u0131n g\xFCncel resmi ba\u015Fvuru / \xF6n de\u011Ferlendirme raporu format\u0131n\u0131 web \xFCzerinden ara\u015Ft\u0131r ve T\xFCrk\xE7e \xF6zetle.
Yar\u0131\u015Fma/Konferans: ${cleanName}
Kategori/Alan: ${cleanCategory}

L\xFCtfen \u015Funlar\u0131 net maddeler halinde \xF6zetle:
1. Rapor veya bildiri t\xFCr\xFC (\xF6r. \xD6TR, \xD6AP, Abstract, Paper, Proposal) ve sayfa/kelime s\u0131n\u0131rlar\u0131
2. Zorunlu b\xF6l\xFCm ba\u015Fl\u0131klar\u0131
3. De\u011Ferlendirme kriterleri ve puan a\u011F\u0131rl\u0131klar\u0131 (varsa)
4. Diskalifiye veya s\u0131k yap\u0131lan kritik hata kurallar\u0131`,
      tools: [{ type: "google_search" }],
      store: false
    });
    const sources = [];
    const seenUrls = /* @__PURE__ */ new Set();
    const rawAny = interaction;
    const collectSource = (title, url) => {
      if (!url || !isSafeHttpUrl(url) || seenUrls.has(url)) return;
      seenUrls.add(url);
      sources.push({
        title: (title || url).slice(0, 120),
        url
      });
    };
    for (const out of rawAny.outputs || []) {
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
    const notes = String(rawAny.output_text || "").trim();
    return {
      notes: notes.slice(0, 4500),
      sources: sources.slice(0, 8),
      webGrounded: notes.length > 40
    };
  } catch (err) {
    console.warn("[Tunga AI] Web format ara\u015Ft\u0131rmas\u0131 atland\u0131:", err instanceof Error ? err.message : err);
    return {
      notes: "",
      sources: [],
      webGrounded: false
    };
  }
}
function buildFallbackRoadmap(params) {
  const { team, members, cleanName, cleanCategory, webNotes, sources, webGrounded, providerUsed } = params;
  const isTubitak = /tübitak|tubitak|2204/i.test(cleanName);
  const isTeknofest = /teknofest/i.test(cleanName);
  const criteria = isTubitak ? [
    { criterion: "Problem / Ara\u015Ft\u0131rma Sorusu", weight: "%20", tip: "\xD6zg\xFCn ve \xF6l\xE7\xFClebilir bir ara\u015Ft\u0131rma sorusu yaz\u0131n." },
    { criterion: "Y\xF6ntem", weight: "%20", tip: "Veri toplama ve deney ad\u0131mlar\u0131n\u0131 tekrarlanabilir anlat\u0131n." },
    { criterion: "Yarat\u0131c\u0131l\u0131k & Etki", weight: "%30", tip: "Toplumsal/teknik katk\u0131y\u0131 somut verilerle g\xF6sterin." },
    { criterion: "Sonu\xE7lar & Tart\u0131\u015Fma", weight: "%30", tip: "Bulgular\u0131 literat\xFCrle kar\u015F\u0131la\u015Ft\u0131r\u0131n." }
  ] : isTeknofest ? [
    { criterion: "\xD6zg\xFCnl\xFCk ve Problem Tan\u0131m\u0131", weight: "%20", tip: "Mevcut \xE7\xF6z\xFCmlerden fark\u0131n\u0131z\u0131 net belirtin." },
    { criterion: "M\xFChendislik Tasar\u0131m\u0131 & Alt Sistemler", weight: "%35", tip: "Blok diyagram, donan\u0131m ve yaz\u0131l\u0131m mimarisi ekleyin." },
    { criterion: "Analizler, Test ve B Plan\u0131", weight: "%25", tip: "Risk tablosu ve do\u011Frulama metriklerini tan\u0131mlay\u0131n." },
    { criterion: "Tak\u0131m Y\xF6netimi & \u0130\u015F-Zaman Plan\u0131", weight: "%20", tip: "Gantt \xE7izelgesi ve b\xFCt\xE7e tablosu olu\u015Fturun." }
  ] : [
    { criterion: "Problem ve Hedef Netli\u011Fi", weight: "%25", tip: "\xC7\xF6z\xFClen sorunu veriyle tan\u0131mlay\u0131n." },
    { criterion: "Y\xF6ntem ve Uygulanabilirlik", weight: "%30", tip: "Zaman plan\u0131 ve teknik mimariyi detayland\u0131r\u0131n." },
    { criterion: "\xD6zg\xFCnl\xFCk ve Etki", weight: "%25", tip: "Benzer \xE7al\u0131\u015Fmalardan ayr\u0131\u015Fan y\xF6n\xFC vurgulay\u0131n." },
    { criterion: "Sunum ve Rapor Kalitesi", weight: "%20", tip: "\u015Eablona ve sayfa/kelime s\u0131n\u0131rlar\u0131na uyun." }
  ];
  const memberTasks = members.map((m, idx) => ({
    student_id: m.student_id,
    anon_id: m.anon_id,
    display_name: m.display_name,
    role: m.role,
    steps: [
      {
        order: 1,
        action: `${cleanName} kapsam\u0131nda ${m.role.toLocaleLowerCase("tr-TR")} sorumlulu\u011Funda mevcut \xF6rnekleri ve rakip \xE7\xF6z\xFCmleri tarama`,
        research_topic: `${cleanCategory} alan\u0131nda son 3 y\u0131l\u0131n en iyi ${m.role.toLocaleLowerCase("tr-TR")} yakla\u015F\u0131mlar\u0131`,
        deliverable: "K\u0131sa literat\xFCr/kar\u015F\u0131la\u015Ft\u0131rma notu (1 sayfa)",
        duration: "1. Hafta"
      },
      {
        order: 2,
        action: `Tak\u0131m mimarisinin ${m.role.toLocaleLowerCase("tr-TR")} b\xF6l\xFCm\xFCn\xFC tasarlama ve di\u011Fer \xFCyelerle aray\xFCz noktalar\u0131n\u0131 e\u015Fitleme`,
        research_topic: `Uygulanabilir ara\xE7, sens\xF6r, k\xFCt\xFCphane veya veri kayna\u011F\u0131 se\xE7imi`,
        deliverable: "G\xF6rev tasar\u0131m tasla\u011F\u0131 ve malzeme/ara\xE7 listesi",
        duration: "2\u20133. Hafta"
      },
      {
        order: 3,
        action: idx === 0 ? "Prototip birle\u015Ftirme, \xF6n de\u011Ferlendirme rapor tasla\u011F\u0131 ve kaynak\xE7a kontrol\xFC" : `${m.role} \xE7\u0131kt\u0131lar\u0131n\u0131n test edilmesi ve \xF6n de\u011Ferlendirme \u015Fablonuna i\u015Flenmesi`,
        research_topic: "Do\u011Frulama metrikleri, risk azaltma ve B plan\u0131 senaryolar\u0131",
        deliverable: "Test kan\u0131tlar\u0131 ve rapora eklenmeye haz\u0131r b\xF6l\xFCm metni",
        duration: "4\u20135. Hafta"
      }
    ]
  }));
  const projectContextLine = [
    team.project_title ? `Proje Ba\u015Fl\u0131\u011F\u0131: ${team.project_title}` : "",
    team.project_topic ? `Konu: ${team.project_topic}` : "",
    team.project_purpose ? `Ama\xE7: ${team.project_purpose}` : ""
  ].filter(Boolean).join(" \xB7 ");
  return {
    competition_name: cleanName,
    category: cleanCategory,
    summary: webNotes.slice(0, 420) || `${team.project_title || team.team_name} i\xE7in ${cleanName} (${cleanCategory}) s\xFCrecine uyumlu a\u015Famal\u0131 yol haritas\u0131 ve \xF6n de\u011Ferlendirme \u015Fablonu.${projectContextLine ? ` (${projectContextLine})` : ""}`,
    generated_at: (/* @__PURE__ */ new Date()).toISOString(),
    provider_used: providerUsed,
    web_grounded: webGrounded,
    web_sources: sources,
    format_overview: {
      document_type: isTubitak ? "\xD6n Ara\u015Ft\u0131rma / Proje Raporu (2\u201320 sayfa)" : isTeknofest ? "\xD6n Tasar\u0131m Raporu (\xD6TR)" : `${cleanName} \xD6n De\u011Ferlendirme / Ba\u015Fvuru Raporu`,
      key_rules: [
        "T\xFCm b\xF6l\xFCmlerde g\xFCncel \u015Fartnamedeki ba\u015Fl\u0131k s\u0131ras\u0131 ve yaz\u0131 tipi korunmal\u0131d\u0131r.",
        "Tak\u0131m i\xE7i i\u015F-zaman \xE7izelgesi her \xFCyenin sorumlulu\u011Funu a\xE7\u0131k\xE7a g\xF6stermelidir.",
        "Kullan\u0131lan t\xFCm kaynaklar standart at\u0131f d\xFCzeninde listelenmelidir."
      ],
      disqualification_warnings: [
        "\u015Eartname izin vermiyorsa okul/kurum veya ki\u015Fisel marka bilgilerini rapor g\xF6vdesine yazmay\u0131n.",
        "Eksik etik izin, intihal veya son ba\u015Fvuru saatini ka\xE7\u0131rma do\u011Frudan elenme sebebidir."
      ],
      evaluation_criteria: criteria
    },
    phases: [
      {
        order: 1,
        title: "Ke\u015Fif ve Literat\xFCr Taramas\u0131",
        duration: "1. Hafta",
        goal: "Problem tan\u0131m\u0131n\u0131 netle\u015Ftirmek ve \u015Fartname gereksinimlerini payla\u015Fmak.",
        deliverables: ["Problem c\xFCmlesi", "Kaynak tarama tablosu", "Hedef kullan\u0131c\u0131 profili"]
      },
      {
        order: 2,
        title: "Tasar\u0131m ve Planlama",
        duration: "2\u20133. Hafta",
        goal: "\xC7\xF6z\xFCm mimarisini, i\u015F b\xF6l\xFCm\xFC tablosunu ve risk plan\u0131n\u0131 kesinle\u015Ftirmek.",
        deliverables: ["Sistem blok diyagram\u0131", "Rol ve zaman \xE7izelgesi", "B\xFCt\xE7e / malzeme listesi"]
      },
      {
        order: 3,
        title: "\u0130lk Prototip ve Veri Toplama",
        duration: "4\u20135. Hafta",
        goal: "Temel i\u015Flevi g\xF6steren bir \xE7\u0131kt\u0131 \xFCretip ilk \xF6l\xE7\xFCmleri kaydetmek.",
        deliverables: ["\xC7al\u0131\u015Fan ilk demo", "Test ve g\xF6zlem tablosu", "\u0130yile\u015Ftirme notlar\u0131"]
      },
      {
        order: 4,
        title: "\xD6n De\u011Ferlendirme Raporu ve Kontrol",
        duration: "6. Hafta",
        goal: "\u015Eablona uygun raporu tamamlamak ve de\u011Ferlendirme kriterleriyle \xE7apraz kontrol yapmak.",
        deliverables: ["Nihai rapor PDF", "Kaynak\xE7a ve ekler", "Dan\u0131\u015Fman onay kontrol\xFC"]
      }
    ],
    member_tasks: memberTasks,
    pre_evaluation_template: [
      {
        section: "1. Proje Ba\u015Fl\u0131\u011F\u0131 ve \xD6zet",
        limit_note: "K\u0131sa ve net (150\u2013250 kelime \xF6nerilir)",
        guidance: "Sorunu, y\xF6ntemi, yenilik\xE7i y\xF6n\xFC ve beklenen etkiyi tek paragrafta \xF6zetleyin.",
        starter_text: `${team.project_title || team.team_name} projesi, ${team.project_topic ? `${team.project_topic} alan\u0131nda` : "[hedef kitle] i\xE7in"} ${team.project_purpose || "[temel problem] sorununa yenilik\xE7i bir \xE7\xF6z\xFCm"} sunmaktad\u0131r.`,
        checklist: ["Hedef kitle net mi?", "Somut ama\xE7 ve \xF6l\xE7\xFClebilir sonu\xE7 var m\u0131?", "Anahtar kelimeler eklendi mi?"]
      },
      {
        section: "2. Problem Tan\u0131m\u0131 ve Ama\xE7",
        limit_note: "0.5\u20131 sayfa",
        guidance: "G\xF6zlem, veri veya g\xFCvenilir kaynaklara dayanarak problemin \xF6nemini a\xE7\u0131klay\u0131n.",
        starter_text: `Konu oda\u011F\u0131 (${team.project_topic || cleanCategory}) \xE7er\xE7evesinde mevcut k\u0131s\u0131tlar \u015Funlard\u0131r: ... Projemizin temel amac\u0131: ${team.project_purpose || "..."}`,
        checklist: ["Benzer \xE7al\u0131\u015Fmalar incelendi mi?", "Kaynak atf\u0131 yap\u0131ld\u0131 m\u0131?"]
      },
      {
        section: "3. Y\xF6ntem / Sistem Tasar\u0131m\u0131",
        limit_note: "1\u20133 sayfa",
        guidance: "Alt sistemleri, i\u015F ak\u0131\u015F\u0131n\u0131, g\xF6rev payla\u015F\u0131m\u0131n\u0131 ve do\u011Frulama y\xF6ntemini ad\u0131m ad\u0131m yaz\u0131n.",
        starter_text: "\xC7\xF6z\xFCm\xFCm\xFCz [mod\xFCl 1], [mod\xFCl 2] ve [mod\xFCl 3] bile\u015Fenlerinden olu\u015Fmaktad\u0131r.",
        checklist: ["Blok diyagram / ak\u0131\u015F \u015Femas\u0131 eklendi mi?", "Her \xFCyenin g\xF6revi belli mi?"]
      },
      {
        section: "4. \u0130\u015F-Zaman Plan\u0131, Riskler ve Kaynak\xE7a",
        limit_note: "1 sayfa",
        guidance: "Haftal\u0131k ilerleme tablosu, olas\u0131 aksakl\u0131klara kar\u015F\u0131 B plan\u0131 ve kaynaklar\u0131 ekleyin.",
        starter_text: "Risk: [olas\u0131 teknik sorun] \u2192 Etki: [orta/y\xFCksek] \u2192 B Plan\u0131: [alternatif \xE7\xF6z\xFCm]",
        checklist: ["Gantt / takvim eklendi mi?", "En az 3 risk ve B plan\u0131 yaz\u0131ld\u0131 m\u0131?", "Kaynak\xE7a bi\xE7imi tutarl\u0131 m\u0131?"]
      }
    ]
  };
}
async function generateTeamRoadmap(params) {
  const { query, cleanName, cleanCategory } = sanitizeCompetitionQuery(
    params.competitionName,
    params.category
  );
  const webResult = await lookupCompetitionFormatFromWeb(cleanName, cleanCategory);
  const memberList = params.team.member_ids.map((id) => {
    const s = params.studentsById.get(id);
    if (!s) return null;
    const role = params.team.roles[id] || s.filter_payload.role_preferences[0] || "\xDCye";
    return {
      student_id: id,
      anon_id: params.team.member_anon_map[id] || s.filter_payload.anon_id,
      display_name: maskTurkishName(s.private_vault.real_name),
      role,
      skills: s.filter_payload.skills.slice(0, 8),
      weekly_hours: s.filter_payload.weekly_hours,
      idea_summary: scrubPII(s.vector_text_fields.project_idea || "", {
        realName: s.private_vault.real_name,
        institutionName: s.private_vault.institution_name
      }).cleaned.slice(0, 260)
    };
  }).filter((x) => x !== null);
  const safeNotes = scrubPII(String(params.customNotes || "")).cleaned.slice(0, 600);
  const safeTitle = scrubPII(String(params.team.project_title || "")).cleaned.slice(0, 180);
  const safePurpose = scrubPII(String(params.team.project_purpose || "")).cleaned.slice(0, 400);
  const safeTopic = scrubPII(String(params.team.project_topic || "")).cleaned.slice(0, 260);
  const prompt = `Sen deneyimli bir proje dan\u0131\u015Fman \xF6\u011Fretmenisin. Onaylanm\u0131\u015F bir \xF6\u011Frenci tak\u0131m\u0131 i\xE7in **${cleanName} (${cleanCategory})** yar\u0131\u015Fmas\u0131/konferans\u0131na \xF6zel detayl\u0131, uygulanabilir ve \xF6\u011Fretmen/\xF6\u011Frenci dostu bir **yol haritas\u0131**, **her \xF6\u011Frencinin s\u0131ras\u0131yla ne yapaca\u011F\u0131 ve ne ara\u015Ft\u0131raca\u011F\u0131** listesi ve **format\u0131na uygun \xF6n de\u011Ferlendirme \u015Fablonu** haz\u0131rla.

TAKIM (ANON\u0130M):
- Tak\u0131m Ad\u0131: ${params.team.team_name}
${safeTitle ? `- Proje Ba\u015Fl\u0131\u011F\u0131: ${safeTitle}` : ""}
${safeTopic ? `- Proje Konusu: ${safeTopic}` : ""}
${safePurpose ? `- Proje Amac\u0131: ${safePurpose}` : ""}
- Kademe: ${params.team.grade_band}
- Uyum Puan\u0131: %${params.team.shared_vision_score}
- E\u015Fle\u015Ftirme Gerek\xE7esi: ${scrubPII(params.team.rationale).cleaned.slice(0, 500)}
- \xDCyeler: ${JSON.stringify(memberList, null, 2)}
${safeNotes ? `- \xD6\u011Fretmen Ek Notu: ${safeNotes}` : ""}

WEB'DEN ALINAN G\xDCNCEL FORMAT \xD6ZET\u0130 (Sorgu: "${query}"):
${webResult.notes || "Web \xF6zeti al\u0131namad\u0131; bilinen resmi standartlara g\xF6re haz\u0131rla."}

KURALLAR:
1. \xC7\u0131kt\u0131 YALNIZCA ge\xE7erli JSON olmal\u0131.
2. T\xFCm metinler sade, anla\u015F\u0131l\u0131r ve motive edici T\xFCrk\xE7e olmal\u0131.
3. "member_tasks" dizisinde TAKIMDAK\u0130 HER \xDCYE i\xE7in kendi "anon_id" ve "role" de\u011Feriyle s\u0131ras\u0131yla (1, 2, 3...) ne yapaca\u011F\u0131, hangi konuyu ara\u015Ft\u0131raca\u011F\u0131 ve ne teslim edece\u011Fi yaz\u0131lmal\u0131.
4. "pre_evaluation_template" yar\u0131\u015Fman\u0131n/konferans\u0131n ger\xE7ek rapor veya ba\u015Fvuru \u015Fablonu b\xF6l\xFCmlerini i\xE7ermeli.

Beklenen JSON yap\u0131s\u0131:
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
  let rawText = "";
  let providerUsed = "template";
  try {
    if (local && local.enabled && local.baseUrl && local.apiKey) {
      const baseUrl = validateStrataBaseUrl(local.baseUrl);
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 18e4);
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${local.apiKey}`
          },
          body: JSON.stringify({
            model: local.model || "default",
            temperature: 0.3,
            messages: [
              {
                role: "system",
                content: "Sen T\xFCrk\xE7e yan\u0131t veren uzman bir yar\u0131\u015Fma ve proje dan\u0131\u015Fman\u0131s\u0131n. Yaln\u0131zca ge\xE7erli JSON \xFCret."
              },
              { role: "user", content: prompt }
            ]
          }),
          signal: controller.signal
        });
        if (!res.ok) throw new Error(`Strata HTTP ${res.status}`);
        const data = await res.json();
        rawText = data?.choices?.[0]?.message?.content?.trim() || "";
        providerUsed = `Strata (${local.model || "yerel"})`;
      } finally {
        clearTimeout(timeout);
      }
    } else if (process.env.GEMINI_API_KEY?.trim()) {
      const ai = new GoogleGenAI3({
        apiKey: process.env.GEMINI_API_KEY.trim(),
        httpOptions: { headers: { "User-Agent": "aistudio-build" } }
      });
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction: "Sen T\xFCrk\xE7e yan\u0131t veren uzman bir yar\u0131\u015Fma ve proje dan\u0131\u015Fman\u0131s\u0131n. Yaln\u0131zca istenen JSON yap\u0131s\u0131n\u0131 \xFCret.",
        input: prompt,
        store: false,
        generation_config: { thinking_level: "low" }
      });
      rawText = interaction.output_text?.trim() || "";
      providerUsed = "Gemini (\xD6nizleme)";
    }
  } catch (err) {
    console.warn("[Tunga AI] Yol haritas\u0131 LLM \xE7a\u011Fr\u0131s\u0131 yedek \u015Fablona d\xFC\u015Ft\xFC:", err instanceof Error ? err.message : err);
  }
  const fallback = buildFallbackRoadmap({
    team: params.team,
    members: memberList.map((m) => ({
      student_id: m.student_id,
      anon_id: m.anon_id,
      display_name: m.display_name,
      role: m.role
    })),
    cleanName,
    cleanCategory,
    webNotes: webResult.notes,
    sources: webResult.sources,
    webGrounded: webResult.webGrounded,
    providerUsed
  });
  if (!rawText) return fallback;
  try {
    const parsed = extractJsonObject2(rawText);
    const memberByAnon = new Map(memberList.map((m) => [m.anon_id, m]));
    const rawTasks = Array.isArray(parsed.member_tasks) ? parsed.member_tasks : [];
    const normalizedTasks = memberList.map((m) => {
      const found = rawTasks.find((t) => {
        const obj = t;
        return obj?.anon_id === m.anon_id;
      });
      const fallbackForMember = fallback.member_tasks.find((f) => f.student_id === m.student_id);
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
          action: String(step.action || "").trim() || "G\xF6rev ad\u0131m\u0131",
          research_topic: String(step.research_topic || "").trim() || "\u0130lgili alan ara\u015Ft\u0131rmas\u0131",
          deliverable: String(step.deliverable || "").trim() || "K\u0131sa ilerleme raporu",
          duration: String(step.duration || "").trim() || `${i + 1}. Hafta`
        }))
      };
    });
    const fo = parsed.format_overview || {};
    const rawCriteria = Array.isArray(fo.evaluation_criteria) ? fo.evaluation_criteria : [];
    const rawPhases = Array.isArray(parsed.phases) ? parsed.phases : [];
    const rawTemplate = Array.isArray(parsed.pre_evaluation_template) ? parsed.pre_evaluation_template : [];
    return {
      competition_name: cleanName,
      category: cleanCategory,
      summary: String(parsed.summary || fallback.summary).slice(0, 1200),
      generated_at: (/* @__PURE__ */ new Date()).toISOString(),
      provider_used: providerUsed,
      web_grounded: webResult.webGrounded,
      web_sources: webResult.sources,
      format_overview: {
        document_type: String(fo.document_type || fallback.format_overview.document_type),
        key_rules: Array.isArray(fo.key_rules) && fo.key_rules.length > 0 ? fo.key_rules.map((x) => String(x)).slice(0, 10) : fallback.format_overview.key_rules,
        disqualification_warnings: Array.isArray(fo.disqualification_warnings) && fo.disqualification_warnings.length > 0 ? fo.disqualification_warnings.map((x) => String(x)).slice(0, 8) : fallback.format_overview.disqualification_warnings,
        evaluation_criteria: rawCriteria.length > 0 ? rawCriteria.slice(0, 8).map((c) => {
          const obj = c;
          return {
            criterion: String(obj.criterion || "Kriter"),
            weight: String(obj.weight || "-"),
            tip: String(obj.tip || "")
          };
        }) : fallback.format_overview.evaluation_criteria
      },
      phases: rawPhases.length > 0 ? rawPhases.slice(0, 10).map((p, i) => {
        const obj = p;
        return {
          order: Number(obj.order) || i + 1,
          title: String(obj.title || `A\u015Fama ${i + 1}`),
          duration: String(obj.duration || `${i + 1}. Hafta`),
          goal: String(obj.goal || ""),
          deliverables: Array.isArray(obj.deliverables) ? obj.deliverables.map((d) => String(d)).slice(0, 8) : []
        };
      }) : fallback.phases,
      member_tasks: normalizedTasks,
      pre_evaluation_template: rawTemplate.length > 0 ? rawTemplate.slice(0, 10).map((s) => {
        const obj = s;
        return {
          section: String(obj.section || "B\xF6l\xFCm"),
          limit_note: String(obj.limit_note || ""),
          guidance: String(obj.guidance || ""),
          starter_text: String(obj.starter_text || ""),
          checklist: Array.isArray(obj.checklist) ? obj.checklist.map((c) => String(c)).slice(0, 8) : []
        };
      }) : fallback.pre_evaluation_template
    };
  } catch {
    return fallback;
  }
}

// server/teamBuilder.ts
import crypto5 from "node:crypto";
var DEFAULT_TOPICS_BY_TRACK = {
  Teknofest: [
    {
      title: "Ak\u0131ll\u0131 \xC7evre ve Afet Erken Uyar\u0131 Sistemi",
      topic: "Nesnelerin \u0130nterneti ve Yapay Zeka Tabanl\u0131 Erken Tespit",
      purpose: "Afet ve \xE7evre risklerini sens\xF6r verileriyle ger\xE7ek zamanl\u0131 analiz ederek erken uyar\u0131 \xFCretmek."
    },
    {
      title: "Otonom G\xF6rev ve G\xF6r\xFCnt\xFC \u0130\u015Fleme Platformu",
      topic: "G\xF6m\xFCl\xFC Sistemler ve Bilgisayarl\u0131 G\xF6r\xFC",
      purpose: "Zorlu saha ko\u015Fullar\u0131nda insan m\xFCdahalesini azaltan g\xFCvenli ve mod\xFCler bir otonom \xE7\xF6z\xFCm geli\u015Ftirmek."
    }
  ],
  T\u00DCB\u0130TAK: [
    {
      title: "S\xFCrd\xFCr\xFClebilir Malzeme ve Veri Analizi \xC7al\u0131\u015Fmas\u0131",
      topic: "\xC7evre Bilimleri ve \u0130statistiksel Modelleme",
      purpose: "Do\u011Fal veya at\u0131k kaynaklar\u0131n yeniden de\u011Ferlendirilmesini deneysel veriler ve tahmin modelleriyle do\u011Frulamak."
    }
  ],
  B\u0130LSEM: [
    {
      title: "Okul ve Kent Ya\u015Fam\u0131 \u0130\xE7in Ak\u0131ll\u0131 Tasar\u0131m",
      topic: "Enerji Verimlili\u011Fi ve G\xFCnl\xFCk Ya\u015Fam Teknolojileri",
      purpose: "\xD6\u011Frencilerin ve toplumun g\xFCnl\xFCk ya\u015Famda kar\u015F\u0131la\u015Ft\u0131\u011F\u0131 somut bir soruna \xF6l\xE7\xFClebilir, s\xFCrd\xFCr\xFClebilir bir prototip \xFCretmek."
    }
  ]
};
function shortTitleFromTopic(topic) {
  const words = topic.replace(/[^\p{L}\p{N}\s-]/gu, " ").trim().split(/\s+/).filter((w) => w.length > 2).slice(0, 4);
  if (words.length === 0) return "Yenilik\xE7i Proje";
  return words.map((w) => w[0].toLocaleUpperCase("tr-TR") + w.slice(1)).join(" ");
}
function buildManualTeamRecord(params) {
  const { store, permittedStudents, input } = params;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const permittedMap = new Map(permittedStudents.map((s) => [s.id, s]));
  const explicitIds = Array.isArray(input.member_ids) ? Array.from(
    new Set(
      input.member_ids.map((id) => String(id).trim()).filter((id) => permittedMap.has(id))
    )
  ) : [];
  let chosenStudents = explicitIds.map((id) => permittedMap.get(id)).filter(Boolean);
  let autoPickedCount = 0;
  if (chosenStudents.length === 0 && input.member_ids === void 0) {
    const assignedIds = /* @__PURE__ */ new Set();
    for (const t of store.teams) {
      for (const mid of t.member_ids) assignedIds.add(mid);
    }
    const unmatchedPermitted = permittedStudents.filter((s) => !assignedIds.has(s.id));
    if (unmatchedPermitted.length > 0) {
      const targetTrack = input.track || unmatchedPermitted[0].filter_payload.track;
      const targetGrade = input.grade_band || unmatchedPermitted[0].filter_payload.grade_band;
      const pool = unmatchedPermitted.filter(
        (s) => s.filter_payload.track === targetTrack && s.filter_payload.grade_band === targetGrade
      );
      const source = pool.length > 0 ? pool : unmatchedPermitted;
      const seenRoles = /* @__PURE__ */ new Set();
      const picked = [];
      for (const s of source) {
        if (picked.length >= 3) break;
        const primaryRole = s.filter_payload.role_preferences[0] || "Ara\u015Ft\u0131rma";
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
  const track = input.track || primaryStudent?.filter_payload.track || "Teknofest";
  const gradeBand = input.grade_band || primaryStudent?.filter_payload.grade_band || "Lise";
  const rawTitle = String(input.project_title || "").trim().slice(0, 180);
  const rawTopic = String(input.project_topic || "").trim().slice(0, 300);
  const rawPurpose = String(input.project_purpose || "").trim().slice(0, 800);
  const rawTeamName = String(input.team_name || "").trim().slice(0, 120);
  const studentIdeaSeed = primaryStudent?.raw_vector_text_fields?.project_idea || primaryStudent?.vector_text_fields?.project_idea || "";
  const presets = DEFAULT_TOPICS_BY_TRACK[track] || DEFAULT_TOPICS_BY_TRACK.Teknofest;
  const fallbackPreset = presets[store.teams.length % presets.length];
  const projectTopic = rawTopic || (rawTitle ? `${rawTitle} kapsam\u0131nda uygulama ve do\u011Frulama` : "") || (rawPurpose ? "Belirlenen proje amac\u0131 do\u011Frultusunda Ar-Ge ve prototip geli\u015Ftirme" : "") || (studentIdeaSeed ? studentIdeaSeed.slice(0, 180) : fallbackPreset.topic);
  const projectTitle = rawTitle || (rawTopic ? shortTitleFromTopic(rawTopic) : "") || (rawPurpose ? shortTitleFromTopic(rawPurpose) : "") || (studentIdeaSeed ? shortTitleFromTopic(studentIdeaSeed) : fallbackPreset.title);
  const projectPurpose = rawPurpose || `${projectTitle} \xE7al\u0131\u015Fmas\u0131 ile ${projectTopic.toLocaleLowerCase("tr-TR")} alan\u0131nda \xF6l\xE7\xFClebilir ve uygulanabilir bir \xE7\xF6z\xFCm geli\u015Ftirmek.`;
  const teamName = rawTeamName || `${shortTitleFromTopic(rawTopic || projectTitle)} Tak\u0131m\u0131` || `${track} Proje Tak\u0131m\u0131 ${store.teams.length + 1}`;
  const roles = {};
  const memberAnonMap = {};
  const usedRoles = /* @__PURE__ */ new Set();
  const fallbackRoleOrder = ["Yaz\u0131l\u0131m", "Ara\u015Ft\u0131rma", "Donan\u0131m", "Tasar\u0131m", "Sunum"];
  for (const stu of chosenStudents) {
    const requestedRole = input.roles?.[stu.id]?.trim();
    let assigned = requestedRole || stu.filter_payload.role_preferences.find((r) => !usedRoles.has(r));
    if (!assigned) {
      assigned = stu.filter_payload.role_preferences[0] || fallbackRoleOrder.find((r) => !usedRoles.has(r)) || "Ara\u015Ft\u0131rma";
    }
    usedRoles.add(assigned);
    roles[stu.id] = assigned;
    memberAnonMap[stu.id] = stu.filter_payload.anon_id;
  }
  if (chosenStudents.length > 0) {
    const chosenSet = new Set(chosenStudents.map((s) => s.id));
    for (const existing of store.teams) {
      existing.member_ids = existing.member_ids.filter((id) => !chosenSet.has(id));
      for (const sid of chosenSet) {
        delete existing.roles[sid];
      }
    }
    store.teams = store.teams.filter((t) => t.member_ids.length > 0 || t.job_id === "manual");
    store.unmatched_student_ids = store.unmatched_student_ids.filter((id) => !chosenSet.has(id));
  }
  const memberCount = chosenStudents.length;
  const distinctRoleCount = new Set(Object.values(roles)).size;
  const score = memberCount === 0 ? 80 : Math.min(98, 76 + distinctRoleCount * 6 + (rawTopic || rawTitle || rawPurpose ? 6 : 0));
  const rationale = memberCount > 0 ? `${teamName}, "${projectTitle}" ba\u015Fl\u0131kl\u0131 \xE7al\u0131\u015Fma i\xE7in ${memberCount} \xFCyeyle (${Array.from(usedRoles).join(", ")}) \xF6zel olarak olu\u015Fturuldu. Ama\xE7: ${projectPurpose}` : `${teamName}, "${projectTitle}" projesi i\xE7in haz\u0131rlanm\u0131\u015F \xE7ekirdek tak\u0131m tasla\u011F\u0131d\u0131r. Tak\u0131m havuzundan veya do\u011Frudan listeden \xFCye ekleyebilirsiniz.`;
  const team = {
    id: `team_man_${crypto5.randomBytes(4).toString("hex")}`,
    job_id: "manual",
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
    status: input.auto_approve ? "approved" : "proposed",
    created_at: now,
    updated_at: now,
    rag_titles: []
  };
  store.teams.unshift(team);
  return { team, autoPickedCount };
}

// server/updater.ts
import { execFile } from "node:child_process";
import crypto6 from "node:crypto";
import fs3 from "node:fs";
import path4 from "node:path";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
var PROJECT_ROOT2 = path4.resolve(process.cwd());
var UPDATE_CONFIG_PATH = path4.join(PROJECT_ROOT2, ".update-config.json");
var DEPS_HASH_PATH = path4.join(PROJECT_ROOT2, ".deps-hash");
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
  const pkgPath = path4.join(PROJECT_ROOT2, "package.json");
  const lockPath = path4.join(PROJECT_ROOT2, "package-lock.json");
  const h = crypto6.createHash("sha256");
  if (fs3.existsSync(pkgPath)) {
    h.update(fs3.readFileSync(pkgPath));
  }
  if (fs3.existsSync(lockPath)) {
    h.update(fs3.readFileSync(lockPath));
  }
  return h.digest("hex");
}
function saveDepsHash() {
  try {
    fs3.writeFileSync(DEPS_HASH_PATH, computePackageJsonHash(), "utf8");
  } catch {
  }
}
function readUpdatePreferences() {
  if (!fs3.existsSync(UPDATE_CONFIG_PATH)) {
    return { autoCheckOnLaunch: true, autoApplyOnLaunch: true };
  }
  try {
    const raw = JSON.parse(fs3.readFileSync(UPDATE_CONFIG_PATH, "utf8"));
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
  fs3.writeFileSync(UPDATE_CONFIG_PATH, JSON.stringify(next, null, 2), "utf8");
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
app.use(express.json({ limit: "15mb" }));
var upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});
var undoEntries = /* @__PURE__ */ new Map();
var ADMIN_ENV_ID = "staff_admin_env";
function getEnvAdminConfig() {
  const password = process.env.ADMIN_PASSWORD?.trim();
  if (!password) return null;
  const username = process.env.ADMIN_USERNAME?.trim() || "Admin";
  return { username, password };
}
function resolveUserFromId(userId) {
  const store = getStore();
  const onlineIds = getActiveOnlineUserIds();
  const envAdmin = getEnvAdminConfig();
  if (userId === ADMIN_ENV_ID && envAdmin) {
    return {
      id: ADMIN_ENV_ID,
      username: envAdmin.username,
      display_name: envAdmin.username,
      role: "admin",
      allowed_file_ids: [],
      allow_all_files: true,
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString(),
      last_seen_at: (/* @__PURE__ */ new Date()).toISOString(),
      is_online: true
    };
  }
  const found = store.staff.find((s) => s.id === userId);
  if (found) return toPublicStaffUser(found, onlineIds);
  if (userId === "staff_admin_claimed" && store.admin_username) {
    return {
      id: "staff_admin_claimed",
      username: store.admin_username,
      display_name: store.admin_username,
      role: "admin",
      allowed_file_ids: [],
      allow_all_files: true,
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      updated_at: (/* @__PURE__ */ new Date()).toISOString(),
      last_seen_at: (/* @__PURE__ */ new Date()).toISOString(),
      is_online: true
    };
  }
  return null;
}
function extractBearerToken(req) {
  const authHeader = String(req.headers.authorization || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) return void 0;
  return authHeader.slice(7).trim() || void 0;
}
function requireAuth(req, res, next) {
  const token = extractBearerToken(req);
  const session = touchSession(token || "");
  if (!session) {
    return res.status(401).json({ error: "Oturum s\xFCreniz doldu. L\xFCtfen tekrar giri\u015F yap\u0131n." });
  }
  const user = resolveUserFromId(session.userId);
  if (!user) {
    deleteSession(token);
    return res.status(401).json({ error: "Hesab\u0131n\u0131z aktif de\u011Fil. Y\xF6netici ile ileti\u015Fime ge\xE7in." });
  }
  const store = getStore();
  const staffAcc = store.staff.find((s) => s.id === user.id);
  if (staffAcc) {
    staffAcc.last_seen_at = (/* @__PURE__ */ new Date()).toISOString();
  }
  req.staffUser = user;
  req.sessionToken = token;
  next();
}
function requireAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.staffUser?.role !== "admin") {
      return res.status(403).json({
        error: "Bu i\u015Flem yaln\u0131zca y\xF6netici (Admin) hesab\u0131 taraf\u0131ndan yap\u0131labilir."
      });
    }
    next();
  });
}
function requireStaffOrAdmin(req, res, next) {
  requireAuth(req, res, () => {
    if (req.staffUser?.role === "student") {
      return res.status(403).json({
        error: "Bu i\u015Flem yaln\u0131zca \xF6\u011Fretmen, idari personel veya y\xF6netici hesaplar\u0131 i\xE7indir."
      });
    }
    next();
  });
}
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
function buildTeamViews(viewMode, user) {
  const store = getStore();
  const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
  const permittedStudentIds = new Set(permittedStudents.map((s) => s.id));
  const studentMap = new Map(store.students.map((s) => [s.id, s]));
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
  const teamsUnsorted = permittedTeams.map((t) => {
    const members = t.member_ids.map((studentId) => {
      const s = studentMap.get(studentId);
      if (!s) return null;
      const canSeeThisMember = user.role === "admin" || permittedStudentIds.has(studentId);
      const anonId = t.member_anon_map[studentId] || s.filter_payload.anon_id;
      const masked = canSeeThisMember ? maskTurkishName(s.private_vault.real_name) : anonId;
      const base = {
        student_id: s.id,
        anon_id: anonId,
        assigned_role: t.roles[studentId] || s.filter_payload.role_preferences[0] || "\xDCye",
        masked_name: masked,
        display_name: viewMode === "anon" || !canSeeThisMember ? anonId : viewMode === "local" ? s.private_vault.real_name : masked,
        institution_code: s.filter_payload.institution_code,
        grade_band: s.filter_payload.grade_band,
        skills: s.filter_payload.skills,
        weekly_hours: s.filter_payload.weekly_hours
      };
      if (viewMode === "local" && canSeeThisMember) {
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
      project_title: t.project_title,
      project_purpose: t.project_purpose,
      project_topic: t.project_topic,
      track: t.track,
      grade_band: t.grade_band,
      shared_vision_score: t.shared_vision_score,
      status: t.status,
      rationale: t.rationale,
      rag_titles: t.rag_titles,
      created_at: t.created_at,
      updated_at: t.updated_at,
      members,
      roadmap: t.roadmap
    };
  });
  const teams = sortTeamsDescending(teamsUnsorted);
  const assignedSet = /* @__PURE__ */ new Set();
  for (const t of store.teams) {
    for (const id of t.member_ids) assignedSet.add(id);
  }
  const unmatched = user.role === "student" ? [] : permittedStudents.filter((s) => !assignedSet.has(s.id)).map((s) => {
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
app.get("/api/auth/status", (req, res) => {
  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const hasClaimedAdmin = Boolean(store.admin_credential_hash && store.admin_username);
  const needsSetup = !envAdmin && !hasClaimedAdmin;
  const token = extractBearerToken(req);
  const session = getSessionByToken(token);
  const user = session ? resolveUserFromId(session.userId) : null;
  res.json({
    needsSetup,
    adminUsesEnv: Boolean(envAdmin),
    authenticated: Boolean(user),
    user
  });
});
app.post("/api/auth/setup-admin", (req, res) => {
  const envAdmin = getEnvAdminConfig();
  const store = getStore();
  if (envAdmin || store.admin_credential_hash) {
    return res.status(409).json({
      error: "Y\xF6netici hesab\u0131 zaten tan\u0131mlanm\u0131\u015F. L\xFCtfen giri\u015F yap\u0131n."
    });
  }
  const username = String(req.body?.username || "Admin").trim();
  const password = String(req.body?.password || "");
  if (username.length < 2 || username.length > 48) {
    return res.status(400).json({ error: "Kullan\u0131c\u0131 ad\u0131 2\u201348 karakter aras\u0131nda olmal\u0131d\u0131r." });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: "\u015Eifre en az 6 karakter olmal\u0131d\u0131r." });
  }
  store.admin_username = username;
  store.admin_credential_hash = hashPassword(password);
  saveStore(store);
  const session = createSession({
    id: "staff_admin_claimed",
    username,
    display_name: username,
    role: "admin"
  });
  res.status(201).json({
    token: session.token,
    user: resolveUserFromId(session.userId)
  });
});
app.post("/api/auth/login", (req, res) => {
  const username = String(req.body?.username || "").trim();
  const password = String(req.body?.password || "");
  if (!username || !password) {
    return res.status(400).json({ error: "Kullan\u0131c\u0131 ad\u0131 ve \u015Fifre zorunludur." });
  }
  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const lowerInput = username.toLocaleLowerCase("tr-TR");
  if (envAdmin && envAdmin.username.toLocaleLowerCase("tr-TR") === lowerInput && timingSafeStringEqual(password, envAdmin.password)) {
    const session = createSession({
      id: ADMIN_ENV_ID,
      username: envAdmin.username,
      display_name: envAdmin.username,
      role: "admin"
    });
    return res.json({ token: session.token, user: resolveUserFromId(session.userId) });
  }
  if (!envAdmin && store.admin_username && store.admin_credential_hash && store.admin_username.toLocaleLowerCase("tr-TR") === lowerInput && verifyPassword(password, store.admin_credential_hash)) {
    const session = createSession({
      id: "staff_admin_claimed",
      username: store.admin_username,
      display_name: store.admin_username,
      role: "admin"
    });
    return res.json({ token: session.token, user: resolveUserFromId(session.userId) });
  }
  const account = store.staff.find(
    (s) => s.username.toLocaleLowerCase("tr-TR") === lowerInput
  );
  if (account && verifyPassword(password, account.password_hash)) {
    account.last_seen_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStore(store);
    const session = createSession({
      id: account.id,
      username: account.username,
      display_name: account.display_name,
      role: account.role
    });
    const onlineIds = getActiveOnlineUserIds();
    return res.json({ token: session.token, user: toPublicStaffUser(account, onlineIds) });
  }
  return res.status(401).json({ error: "Kullan\u0131c\u0131 ad\u0131 veya \u015Fifre hatal\u0131." });
});
app.post("/api/auth/logout", (req, res) => {
  const token = extractBearerToken(req);
  const session = getSessionByToken(token);
  if (session) {
    const store = getStore();
    const acc = store.staff.find((s) => s.id === session.userId);
    if (acc) {
      acc.last_seen_at = new Date(Date.now() - 5 * 60 * 1e3).toISOString();
      saveStore(store);
    }
  }
  deleteSession(token);
  res.json({ ok: true });
});
app.post("/api/auth/heartbeat", requireAuth, (req, res) => {
  const user = req.staffUser;
  const store = getStore();
  const acc = store.staff.find((s) => s.id === user.id);
  if (acc) {
    acc.last_seen_at = (/* @__PURE__ */ new Date()).toISOString();
  }
  res.json({ ok: true, user: resolveUserFromId(user.id) });
});
app.get("/api/admin/staff", requireAdmin, (_req, res) => {
  const store = getStore();
  const onlineIds = getActiveOnlineUserIds();
  const staff = store.staff.map((s) => toPublicStaffUser(s, onlineIds));
  const datasets = [
    {
      id: DEMO_DATASET_ID,
      label: "Yerle\u015Fik / Manuel \xD6\u011Frenci Kay\u0131tlar\u0131",
      count: store.students.filter((stu) => {
        const inImported = store.imported_files.some((f) => f.student_ids.includes(stu.id));
        return !inImported;
      }).length
    },
    ...store.imported_files.map((f) => ({
      id: f.id,
      label: f.file_name,
      count: f.count,
      imported_at: f.imported_at
    }))
  ];
  const studentsSummary = store.students.map((s) => ({
    id: s.id,
    real_name: s.private_vault.real_name,
    anon_id: s.filter_payload.anon_id,
    grade_band: s.filter_payload.grade_band,
    track: s.filter_payload.track
  }));
  res.json({ staff, datasets, students: studentsSummary });
});
app.post("/api/admin/staff", requireAdmin, (req, res) => {
  const username = String(req.body?.username || "").trim();
  const displayName = String(req.body?.display_name || username).trim();
  const password = String(req.body?.password || "");
  const requestedRole = String(req.body?.role || "client").trim();
  const role = requestedRole === "student" ? "student" : "client";
  const linkedStudentId = role === "student" && req.body?.linked_student_id ? String(req.body.linked_student_id).trim() || void 0 : void 0;
  const allowAllFiles = role === "student" ? false : Boolean(req.body?.allow_all_files);
  const allowedFileIds = role === "student" ? [] : Array.isArray(req.body?.allowed_file_ids) ? req.body.allowed_file_ids.map((x) => String(x)) : [];
  if (username.length < 2 || username.length > 48) {
    return res.status(400).json({ error: "Kullan\u0131c\u0131 ad\u0131 2\u201348 karakter olmal\u0131d\u0131r." });
  }
  if (password.length < 4) {
    return res.status(400).json({ error: "\u015Eifre en az 4 karakter olmal\u0131d\u0131r." });
  }
  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const lower = username.toLocaleLowerCase("tr-TR");
  if (envAdmin?.username.toLocaleLowerCase("tr-TR") === lower || store.admin_username?.toLocaleLowerCase("tr-TR") === lower || store.staff.some((s) => s.username.toLocaleLowerCase("tr-TR") === lower)) {
    return res.status(409).json({ error: "Bu kullan\u0131c\u0131 ad\u0131 zaten kullan\u0131mda." });
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const account = {
    id: `staff_${crypto7.randomBytes(4).toString("hex")}`,
    username,
    display_name: displayName.slice(0, 80) || username,
    role,
    linked_student_id: linkedStudentId,
    password_hash: hashPassword(password),
    allowed_file_ids: allowedFileIds,
    allow_all_files: allowAllFiles,
    created_at: now,
    updated_at: now
  };
  store.staff.push(account);
  saveStore(store);
  res.status(201).json({
    staffMember: toPublicStaffUser(account, getActiveOnlineUserIds())
  });
});
app.put("/api/admin/staff/:staffId", requireAdmin, (req, res) => {
  const store = getStore();
  const account = store.staff.find((s) => s.id === req.params.staffId);
  if (!account) {
    return res.status(404).json({ error: "Hesap bulunamad\u0131." });
  }
  if (typeof req.body?.display_name === "string" && req.body.display_name.trim()) {
    account.display_name = req.body.display_name.trim().slice(0, 80);
  }
  if (req.body?.role === "student" || req.body?.role === "client") {
    account.role = req.body.role;
    if (account.role === "student") {
      account.allow_all_files = false;
      account.allowed_file_ids = [];
    }
  }
  if (req.body?.linked_student_id !== void 0) {
    account.linked_student_id = String(req.body.linked_student_id || "").trim() || void 0;
  }
  if (typeof req.body?.password === "string" && req.body.password.length > 0) {
    if (req.body.password.length < 4) {
      return res.status(400).json({ error: "Yeni \u015Fifre en az 4 karakter olmal\u0131d\u0131r." });
    }
    account.password_hash = hashPassword(req.body.password);
  }
  if (account.role !== "student") {
    if (typeof req.body?.allow_all_files === "boolean") {
      account.allow_all_files = req.body.allow_all_files;
    }
    if (Array.isArray(req.body?.allowed_file_ids)) {
      account.allowed_file_ids = req.body.allowed_file_ids.map((x) => String(x));
    }
  }
  account.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  saveStore(store);
  res.json({
    staffMember: toPublicStaffUser(account, getActiveOnlineUserIds())
  });
});
app.post("/api/admin/staff/:staffId/grant-all", requireAdmin, (req, res) => {
  const store = getStore();
  const account = store.staff.find((s) => s.id === req.params.staffId);
  if (!account) {
    return res.status(404).json({ error: "Personel hesab\u0131 bulunamad\u0131." });
  }
  account.allow_all_files = true;
  account.allowed_file_ids = [
    DEMO_DATASET_ID,
    ...store.imported_files.map((f) => f.id)
  ];
  account.updated_at = (/* @__PURE__ */ new Date()).toISOString();
  saveStore(store);
  res.json({
    ok: true,
    staffMember: toPublicStaffUser(account, getActiveOnlineUserIds())
  });
});
app.delete("/api/admin/staff/:staffId", requireAdmin, (req, res) => {
  const store = getStore();
  const id = req.params.staffId;
  const before = store.staff.length;
  store.staff = store.staff.filter((s) => s.id !== id);
  if (store.staff.length === before) {
    return res.status(404).json({ error: "Personel hesab\u0131 bulunamad\u0131." });
  }
  deleteSessionsForUser(id);
  saveStore(store);
  res.json({ ok: true });
});
app.get("/api/admin/backup-payload", requireAdmin, (_req, res) => {
  const store = getStore();
  const onlineIds = getActiveOnlineUserIds();
  const datasetByStudentId = /* @__PURE__ */ new Map();
  for (const f of store.imported_files) {
    for (const sid of f.student_ids) {
      datasetByStudentId.set(sid, f.file_name);
    }
  }
  const candidates = store.students.map((s) => ({
    anonId: s.filter_payload.anon_id,
    gradeBand: s.filter_payload.grade_band,
    track: s.filter_payload.track,
    institutionCode: s.filter_payload.institution_code,
    weeklyHours: s.filter_payload.weekly_hours,
    rolePreferences: s.filter_payload.role_preferences.slice(0, 8),
    skills: s.filter_payload.skills.slice(0, 24),
    datasetLabel: datasetByStudentId.get(s.id) || "Yerle\u015Fik Havuz"
  }));
  const teams = store.teams.map((t) => {
    const memberCodes = [];
    const memberRoles = {};
    for (const mid of t.member_ids) {
      const stu = store.students.find((s) => s.id === mid);
      const code = t.member_anon_map[mid] || stu?.filter_payload.anon_id || mid;
      memberCodes.push(code);
      memberRoles[code] = t.roles[mid] || "\xDCye";
    }
    return {
      teamId: t.id,
      teamName: t.team_name,
      track: t.track,
      gradeBand: t.grade_band,
      sharedVisionScore: t.shared_vision_score,
      status: t.status,
      rationale: scrubPII(t.rationale || "").cleaned.slice(0, 4e3),
      memberCodes,
      memberRoles,
      roadmapSummary: t.roadmap ? scrubPII(t.roadmap.summary || "").cleaned.slice(0, 4e3) : void 0,
      competitionName: t.roadmap?.competition_name
    };
  });
  const presence = store.staff.map((s) => ({
    staffId: s.id,
    displayName: s.display_name,
    role: s.role,
    isOnline: onlineIds.has(s.id)
  }));
  res.json({
    workspaceLabel: "Tunga AI \xC7al\u0131\u015Fma Alan\u0131",
    candidates,
    teams,
    presence
  });
});
app.get("/api/sync/export-vault", requireAdmin, (_req, res) => {
  const store = getStore();
  res.json({
    vaultPayload: {
      version: store.version,
      admin_username: store.admin_username,
      admin_credential_hash: store.admin_credential_hash,
      staff: store.staff,
      students: store.students,
      imported_files: store.imported_files,
      regulations: store.regulations,
      rules: store.rules,
      teams: store.teams,
      unmatched_student_ids: store.unmatched_student_ids,
      institution_codes: store.institution_codes,
      chat_sessions: store.chat_sessions,
      generated_docs: store.generated_docs,
      jobs: []
    },
    summaryHint: `${store.students.length} \xF6\u011Frenci \xB7 ${store.teams.length} tak\u0131m \xB7 ${store.staff.length} hesap`
  });
});
app.post("/api/sync/restore-vault", (req, res) => {
  const store = getStore();
  const envAdmin = getEnvAdminConfig();
  const hasClaimedAdmin = Boolean(store.admin_credential_hash && store.admin_username);
  const needsSetup = !envAdmin && !hasClaimedAdmin;
  if (!needsSetup) {
    const token = extractBearerToken(req);
    const session = getSessionByToken(token);
    const user = session ? resolveUserFromId(session.userId) : null;
    if (!user || user.role !== "admin") {
      return res.status(403).json({
        error: "Mevcut \xE7al\u0131\u015Fma alan\u0131n\u0131n \xFCzerine geri y\xFCkleme yaln\u0131zca y\xF6netici taraf\u0131ndan yap\u0131labilir."
      });
    }
  }
  const candidate = req.body?.vaultPayload;
  if (!candidate || typeof candidate !== "object" || !Array.isArray(candidate.students)) {
    return res.status(400).json({ error: "Ge\xE7ersiz veya bozuk yedek paketi." });
  }
  const restored = replaceStore({
    version: Number(candidate.version) || 1,
    students: candidate.students,
    imported_files: Array.isArray(candidate.imported_files) ? candidate.imported_files : [],
    regulations: Array.isArray(candidate.regulations) ? candidate.regulations : store.regulations,
    rules: candidate.rules || store.rules,
    teams: Array.isArray(candidate.teams) ? candidate.teams : [],
    unmatched_student_ids: Array.isArray(candidate.unmatched_student_ids) ? candidate.unmatched_student_ids : [],
    jobs: [],
    institution_codes: candidate.institution_codes || {},
    staff: Array.isArray(candidate.staff) ? candidate.staff : [],
    chat_sessions: Array.isArray(candidate.chat_sessions) ? candidate.chat_sessions : [],
    generated_docs: Array.isArray(candidate.generated_docs) ? candidate.generated_docs : [],
    admin_username: candidate.admin_username,
    admin_credential_hash: candidate.admin_credential_hash
  });
  clearAllSessions();
  res.json({
    ok: true,
    restoredAdminUsername: restored.admin_username || envAdmin?.username || "Admin",
    counts: {
      students: restored.students.length,
      teams: restored.teams.length,
      staff: restored.staff.length
    }
  });
});
app.get("/api/health", requireAuth, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const provider = getActiveProvider();
  const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
  res.json({
    ok: true,
    mode: provider.mode,
    providerLabel: provider.providerLabel,
    model: provider.model,
    maskedStrataUrl: user.role === "admin" ? provider.maskedStrataUrl : null,
    storagePath: user.role === "admin" ? STORE_PATH : "",
    queue: getQueueStatus(),
    counts: {
      students: permittedStudents.length,
      teams: permittedTeams.length,
      approvedTeams: permittedTeams.filter((t) => t.status === "approved").length,
      regulations: store.regulations.length
    },
    isLoopbackRequest: isLoopbackRequest(req)
  });
});
app.get("/api/settings", requireAdmin, (req, res) => {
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
app.post("/api/settings/test-strata", requireAdmin, requireLoopback, async (req, res) => {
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
app.put("/api/settings/strata", requireAdmin, requireLoopback, (req, res) => {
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
app.post("/api/settings/clear-strata", requireAdmin, requireLoopback, (_req, res) => {
  clearLocalStrataConfig();
  const provider = getActiveProvider();
  res.json({ ok: true, mode: provider.mode, providerLabel: provider.providerLabel });
});
app.get("/api/update/status", requireAdmin, requireLoopback, async (req, res) => {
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
app.put("/api/update/preferences", requireAdmin, requireLoopback, (req, res) => {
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
app.post("/api/update/connect-repo", requireAdmin, requireLoopback, async (req, res) => {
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
app.post("/api/update/apply", requireAdmin, requireLoopback, async (_req, res) => {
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
app.get("/api/students", requireAuth, (req, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser);
  res.json({
    students: permitted.map(formatStudentForClient),
    demoCount: permitted.filter((s) => s.is_demo).length
  });
});
app.get("/api/students/imports", requireAuth, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const files = user.role === "admin" || user.allow_all_files ? store.imported_files : store.imported_files.filter((f) => canUserAccessDataset(user, f.id));
  res.json({ importedFiles: files });
});
app.delete("/api/students/imports/:importId", requireAdmin, (req, res) => {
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
  for (const s of store.staff) {
    s.allowed_file_ids = s.allowed_file_ids.filter((fid) => fid !== importId);
  }
  saveStore(store);
  res.json({
    ok: true,
    removedStudents,
    remainingStudents: store.students.length
  });
});
app.post("/api/students", requireStaffOrAdmin, (req, res) => {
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
      id: `stu_${crypto7.randomBytes(4).toString("hex")}`,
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
app.put("/api/students/:id", requireAuth, (req, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser);
  if (!permitted.some((s) => s.id === req.params.id)) {
    return res.status(403).json({ error: "Bu \xF6\u011Frenci kayd\u0131n\u0131 d\xFCzenleme yetkiniz yok." });
  }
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
app.delete("/api/students/:id", requireAdmin, (req, res) => {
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
app.post("/api/students/:id/document", requireAuth, upload.single("file"), async (req, res) => {
  try {
    const store = getStore();
    const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser);
    if (!permitted.some((s) => s.id === req.params.id)) {
      return res.status(403).json({ error: "Bu \xF6\u011Frenci kayd\u0131na eri\u015Fim yetkiniz yok." });
    }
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
app.delete("/api/students/:id/document", requireAuth, (req, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser);
  if (!permitted.some((s) => s.id === req.params.id)) {
    return res.status(403).json({ error: "Bu \xF6\u011Frenci kayd\u0131na eri\u015Fim yetkiniz yok." });
  }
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
app.post("/api/students/import", requireStaffOrAdmin, (req, res) => {
  try {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    if (rows.length === 0) {
      return res.status(400).json({ error: "\u0130\xE7e aktar\u0131lacak ge\xE7erli sat\u0131r bulunamad\u0131." });
    }
    const rawFileName = String(req.body?.file_name || "").trim();
    const safeFileName = rawFileName ? path5.basename(rawFileName.replace(/\\/g, "/")).slice(0, 140) || "ice-aktarim.csv" : "ice-aktarim.csv";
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
      const studentId = `stu_${crypto7.randomBytes(4).toString("hex")}`;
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
      const importId = `imp_${crypto7.randomBytes(4).toString("hex")}`;
      importedFile = {
        id: importId,
        file_name: safeFileName,
        imported_at: now,
        student_ids: createdStudentIds,
        count: importedCount
      };
      store.imported_files.unshift(importedFile);
      if (req.staffUser?.role === "client") {
        const uploader = store.staff.find((s) => s.id === req.staffUser.id);
        if (uploader && !uploader.allowed_file_ids.includes(importId)) {
          uploader.allowed_file_ids.push(importId);
        }
      }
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
app.get("/api/students/:id/payload-preview", requireAuth, (req, res) => {
  const store = getStore();
  const permitted = filterStudentsByAccess(store.students, store.imported_files, req.staffUser);
  if (!permitted.some((s) => s.id === req.params.id)) {
    return res.status(403).json({ error: "Bu \xF6\u011Frenci kayd\u0131na eri\u015Fim yetkiniz yok." });
  }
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
app.get("/api/regulations", requireAuth, (_req, res) => {
  const store = getStore();
  res.json({ regulations: store.regulations });
});
app.post("/api/regulations", requireAuth, upload.single("file"), async (req, res) => {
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
    const regId = `reg_${crypto7.randomBytes(4).toString("hex")}`;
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
app.delete("/api/regulations/:id", requireAdmin, (req, res) => {
  const store = getStore();
  const before = store.regulations.length;
  store.regulations = store.regulations.filter((r) => r.id !== req.params.id);
  if (store.regulations.length === before) {
    return res.status(404).json({ error: "Y\xF6netmelik bulunamad\u0131." });
  }
  saveStore(store);
  res.json({ ok: true });
});
app.get("/api/rules", requireAuth, (_req, res) => {
  res.json({ rules: getStore().rules });
});
app.put("/api/rules", requireAdmin, (req, res) => {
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
app.get("/api/matching/preview", requireStaffOrAdmin, (_req, res) => {
  res.json({
    batches: previewMatchingBatches(),
    provider: getActiveProvider(),
    queue: getQueueStatus()
  });
});
app.post("/api/matching/run", requireStaffOrAdmin, (_req, res) => {
  try {
    const job = enqueueMatchingJob();
    res.status(202).json({ job });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "E\u015Fle\u015Ftirme ba\u015Flat\u0131lamad\u0131." });
  }
});
app.get("/api/matching/jobs", requireStaffOrAdmin, (_req, res) => {
  const store = getStore();
  res.json({ jobs: store.jobs, queue: getQueueStatus() });
});
app.get("/api/matching/jobs/:jobId", requireAuth, (req, res) => {
  const store = getStore();
  const job = store.jobs.find((j) => j.id === req.params.jobId);
  if (!job) return res.status(404).json({ error: "E\u015Fle\u015Ftirme i\u015Fi bulunamad\u0131." });
  res.json({ job, queue: getQueueStatus() });
});
app.get("/api/teams", requireAuth, (req, res) => {
  const viewParam = String(req.query.view || "masked");
  const viewMode = viewParam === "anon" || viewParam === "local" ? viewParam : "masked";
  res.json({
    view: viewMode,
    ...buildTeamViews(viewMode, req.staffUser)
  });
});
app.post("/api/teams/manual", requireStaffOrAdmin, (req, res) => {
  try {
    const store = getStore();
    const user = req.staffUser;
    const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
    const body = req.body || {};
    const { team, autoPickedCount } = buildManualTeamRecord({
      store,
      permittedStudents,
      input: {
        team_name: typeof body.team_name === "string" ? body.team_name : void 0,
        member_ids: Array.isArray(body.member_ids) ? body.member_ids : void 0,
        roles: body.roles && typeof body.roles === "object" ? body.roles : void 0,
        project_title: typeof body.project_title === "string" ? body.project_title : void 0,
        project_purpose: typeof body.project_purpose === "string" ? body.project_purpose : void 0,
        project_topic: typeof body.project_topic === "string" ? body.project_topic : void 0,
        track: body.track ? sanitizeTrack(body.track) : void 0,
        grade_band: body.grade_band ? sanitizeGradeBand(body.grade_band) : void 0,
        auto_approve: Boolean(body.auto_approve)
      }
    });
    saveStore(store);
    const viewMode = body.view === "anon" || body.view === "local" ? body.view : "masked";
    res.status(201).json({
      ok: true,
      createdTeamId: team.id,
      autoPickedCount,
      ...buildTeamViews(viewMode, user)
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : "Tak\u0131m olu\u015Fturulamad\u0131." });
  }
});
app.patch("/api/teams/:teamId", requireStaffOrAdmin, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
  if (!permittedTeams.some((t) => t.id === req.params.teamId)) {
    return res.status(403).json({ error: "Bu tak\u0131m \xFCzerinde d\xFCzenleme yetkiniz yok." });
  }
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
  } else if (action === "update_project") {
    if (typeof req.body?.team_name === "string" && req.body.team_name.trim()) {
      team.team_name = req.body.team_name.trim().slice(0, 120);
    }
    if (typeof req.body?.project_title === "string") {
      team.project_title = req.body.project_title.trim().slice(0, 180);
    }
    if (typeof req.body?.project_purpose === "string") {
      team.project_purpose = req.body.project_purpose.trim().slice(0, 800);
    }
    if (typeof req.body?.project_topic === "string") {
      team.project_topic = req.body.project_topic.trim().slice(0, 300);
    }
    team.updated_at = now;
  } else {
    return res.status(400).json({ error: "Desteklenmeyen tak\u0131m i\u015Flemi." });
  }
  saveStore(store);
  const viewMode = req.body?.view === "anon" || req.body?.view === "local" ? req.body.view : "masked";
  res.json({ ok: true, ...buildTeamViews(viewMode, user) });
});
app.post("/api/teams/:teamId/roadmap", requireStaffOrAdmin, async (req, res) => {
  try {
    const store = getStore();
    const user = req.staffUser;
    const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
    if (!permittedTeams.some((t) => t.id === req.params.teamId)) {
      return res.status(403).json({ error: "Bu tak\u0131m i\xE7in yol haritas\u0131 olu\u015Fturma yetkiniz yok." });
    }
    const team = store.teams.find((t) => t.id === req.params.teamId);
    if (!team) return res.status(404).json({ error: "Tak\u0131m bulunamad\u0131." });
    if (team.status !== "approved") {
      return res.status(400).json({
        error: "S\xFCreden tasarruf etmek i\xE7in yol haritas\u0131 yaln\u0131zca onaylanan tak\u0131mlar i\xE7in \xFCretilir."
      });
    }
    const competitionName = String(req.body?.competition_name || team.roadmap?.competition_name || team.track).trim();
    const category = String(req.body?.category || team.roadmap?.category || team.grade_band).trim();
    const customNotes = String(req.body?.custom_notes || "").trim();
    const studentsById = new Map(store.students.map((s) => [s.id, s]));
    const roadmap = await generateTeamRoadmap({
      team,
      studentsById,
      competitionName,
      category,
      customNotes
    });
    team.roadmap = roadmap;
    team.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStore(store);
    const viewMode = req.body?.view === "anon" || req.body?.view === "local" ? req.body.view : "masked";
    res.json({ ok: true, roadmap, ...buildTeamViews(viewMode, user) });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Yol haritas\u0131 olu\u015Fturulamad\u0131."
    });
  }
});
app.get("/api/teams/:teamId/roadmap/pdf", requireAuth, async (req, res) => {
  try {
    const store = getStore();
    const user = req.staffUser;
    const viewParam = String(req.query.view || "masked");
    const viewMode = viewParam === "anon" || viewParam === "local" ? viewParam : "masked";
    const { teams } = buildTeamViews(viewMode, user);
    const teamView = teams.find((t) => t.id === req.params.teamId);
    if (!teamView) {
      return res.status(404).json({ error: "Tak\u0131m bulunamad\u0131 veya eri\u015Fim yetkiniz yok." });
    }
    if (!teamView.roadmap) {
      return res.status(400).json({ error: "Bu tak\u0131m i\xE7in hen\xFCz olu\u015Fturulmu\u015F yol haritas\u0131 yok." });
    }
    const docRecord = buildRoadmapDocument(teamView, teamView.roadmap, user.id);
    const pdfBuffer = await generateDocumentPdfBuffer(docRecord);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${sanitizePdfFilename(docRecord.file_name)}"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "PDF olu\u015Fturulamad\u0131." });
  }
});
app.get("/api/teams/export", requireAuth, (req, res) => {
  const modeParam = String(req.query.mode || "masked");
  const mode = modeParam === "anon" || modeParam === "local" ? modeParam : "masked";
  const { teams, unmatched } = buildTeamViews(mode, req.staffUser);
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
function createWelcomeMessage(user, studentCount, teamCount) {
  const scopeText = user.role === "student" ? `kay\u0131tl\u0131 oldu\u011Funuz ${teamCount} tak\u0131m\u0131 inceleyebilir, projeniz ve rapor \u015Fablonlar\u0131n\u0131z hakk\u0131nda rehberlik ve PDF \xE7\u0131kt\u0131 alabilirsiniz.` : `eri\u015Fim izniniz olan ${studentCount} \xF6\u011Frenci ve ${teamCount} tak\u0131m\u0131 inceleyip proje, rol veya yol haritas\u0131 d\xFCzenleme \xF6nerileri ile PDF raporlar haz\u0131rlayabilirim. Ham \xF6\u011Frenci kay\u0131tlar\u0131 ise g\xFCvenlik gere\u011Fi kilitlidir.`;
  return {
    id: `welcome_${crypto7.randomBytes(3).toString("hex")}`,
    role: "assistant",
    content: `Merhaba ${user.display_name}! Ben Tunga AI Asistan. Normal bir sohbet asistan\u0131 olarak her konuda destek olabilirim; ayr\u0131ca ${scopeText}`,
    created_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
app.get("/api/assistant/sessions", requireAuth, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const sessionsList = store.chat_sessions.filter((s) => s.user_id === user.id).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  res.json({ sessions: sessionsList });
});
app.post("/api/assistant/sessions", requireAuth, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
  const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const title = String(req.body?.title || "Yeni Sohbet").trim().slice(0, 80) || "Yeni Sohbet";
  const newSession = {
    id: `chat_${crypto7.randomBytes(5).toString("hex")}`,
    user_id: user.id,
    title,
    created_at: now,
    updated_at: now,
    messages: [createWelcomeMessage(user, permittedStudents.length, permittedTeams.length)]
  };
  store.chat_sessions.unshift(newSession);
  const userSessions = store.chat_sessions.filter((s) => s.user_id === user.id);
  if (userSessions.length > 30) {
    const keepIds = new Set(userSessions.slice(0, 30).map((s) => s.id));
    store.chat_sessions = store.chat_sessions.filter(
      (s) => s.user_id !== user.id || keepIds.has(s.id)
    );
  }
  saveStore(store);
  res.status(201).json({ session: newSession });
});
app.delete("/api/assistant/sessions/:sessionId", requireAuth, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const target = store.chat_sessions.find((s) => s.id === req.params.sessionId);
  if (!target) return res.status(404).json({ error: "Sohbet bulunamad\u0131." });
  if (target.user_id !== user.id) {
    return res.status(403).json({ error: "Bu sohbet ge\xE7mi\u015Fini silme yetkiniz yok." });
  }
  store.chat_sessions = store.chat_sessions.filter((s) => s.id !== req.params.sessionId);
  saveStore(store);
  res.json({ ok: true });
});
app.post("/api/assistant/proposal-status", requireAuth, (req, res) => {
  const store = getStore();
  const user = req.staffUser;
  const sessionId = String(req.body?.session_id || "");
  const messageId = String(req.body?.message_id || "");
  const status = req.body?.status;
  const systemNote = typeof req.body?.system_note === "string" ? req.body.system_note.trim() : "";
  const session = store.chat_sessions.find(
    (s) => s.id === sessionId && s.user_id === user.id
  );
  if (session) {
    const msg = session.messages.find((m) => m.id === messageId);
    if (msg && status) {
      msg.proposal_status = status;
    }
    if (systemNote) {
      session.messages.push({
        id: `sys_${crypto7.randomBytes(4).toString("hex")}`,
        role: "assistant",
        content: systemNote,
        created_at: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    saveStore(store);
  }
  res.json({ ok: true, session: session || null });
});
app.post("/api/assistant/chat", requireAuth, async (req, res) => {
  try {
    const message = String(req.body?.message || "").trim();
    if (!message) {
      return res.status(400).json({ error: "Mesaj bo\u015F olamaz." });
    }
    const sessionId = typeof req.body?.session_id === "string" ? req.body.session_id.trim() : "";
    const history = Array.isArray(req.body?.history) ? req.body.history.filter((h) => h && typeof h === "object").map((h) => ({
      role: h.role === "assistant" ? "assistant" : "user",
      content: String(h.content || "").slice(0, 1200)
    })) : [];
    const reviseContext = req.body?.revise_context && typeof req.body.revise_context === "object" ? req.body.revise_context : null;
    const store = getStore();
    const user = req.staffUser;
    const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
    const permittedTeams = sortTeamsDescending(
      filterTeamsByAccess(store.teams, store.students, store.imported_files, user)
    );
    const result = await chatWithAssistant({
      message,
      history,
      reviseContext,
      user,
      permittedStudents,
      permittedTeams,
      rules: store.rules
    });
    let docRef = null;
    if (result.document) {
      store.generated_docs.unshift(result.document);
      if (store.generated_docs.length > 80) {
        store.generated_docs = store.generated_docs.slice(0, 80);
      }
      docRef = {
        id: result.document.id,
        title: result.document.title,
        file_name: result.document.file_name,
        doc_type: result.document.doc_type,
        team_id: result.document.team_id,
        created_at: result.document.created_at
      };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const userMsg = {
      id: `u_${crypto7.randomBytes(4).toString("hex")}`,
      role: "user",
      content: message,
      created_at: now
    };
    const assistantMsg = {
      id: `a_${crypto7.randomBytes(4).toString("hex")}`,
      role: "assistant",
      content: result.reply,
      created_at: (/* @__PURE__ */ new Date()).toISOString(),
      proposal: result.proposal,
      proposal_status: result.proposal ? "pending" : void 0,
      document_ref: docRef
    };
    let activeSession = sessionId ? store.chat_sessions.find((s) => s.id === sessionId && s.user_id === user.id) : void 0;
    if (!activeSession) {
      activeSession = {
        id: `chat_${crypto7.randomBytes(5).toString("hex")}`,
        user_id: user.id,
        title: message.slice(0, 52),
        created_at: now,
        updated_at: now,
        messages: [
          createWelcomeMessage(user, permittedStudents.length, permittedTeams.length),
          userMsg,
          assistantMsg
        ]
      };
      store.chat_sessions.unshift(activeSession);
    } else {
      if (activeSession.title === "Yeni Sohbet") {
        activeSession.title = message.slice(0, 52);
      }
      activeSession.messages.push(userMsg, assistantMsg);
      activeSession.updated_at = (/* @__PURE__ */ new Date()).toISOString();
    }
    saveStore(store);
    res.json({
      reply: result.reply,
      proposal: result.proposal,
      document_ref: docRef,
      provider: result.provider,
      session: activeSession,
      userMessageId: userMsg.id,
      assistantMessageId: assistantMsg.id
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : "Asistan yan\u0131t \xFCretemedi."
    });
  }
});
app.get("/api/documents/:docId/pdf", requireAuth, async (req, res) => {
  try {
    const store = getStore();
    const user = req.staffUser;
    const docRecord = store.generated_docs.find((d) => d.id === req.params.docId);
    if (!docRecord) {
      return res.status(404).json({ error: "PDF belgesi bulunamad\u0131." });
    }
    if (docRecord.user_id !== user.id && user.role !== "admin") {
      return res.status(403).json({ error: "Bu belgeyi indirme yetkiniz yok." });
    }
    const pdfBuffer = await generateDocumentPdfBuffer(docRecord);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${sanitizePdfFilename(docRecord.file_name)}"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "PDF dosyas\u0131 olu\u015Fturulamad\u0131." });
  }
});
app.post("/api/assistant/apply", requireStaffOrAdmin, async (req, res) => {
  try {
    const proposal = req.body?.proposal;
    if (!proposal || typeof proposal !== "object") {
      return res.status(400).json({ error: "Uygulanacak \xF6neri bulunamad\u0131." });
    }
    const store = getStore();
    const user = req.staffUser;
    const permittedStudents = filterStudentsByAccess(store.students, store.imported_files, user);
    const permittedTeams = filterTeamsByAccess(store.teams, store.students, store.imported_files, user);
    const previousUnmatchedIds = [...store.unmatched_student_ids];
    const applied = applyEditProposal(
      store,
      proposal,
      new Set(permittedTeams.map((t) => t.id)),
      new Set(permittedStudents.map((s) => s.id)),
      user.role
    );
    if (!applied.ok || !applied.previousTeamSnapshot || !applied.team) {
      return res.status(400).json({ error: applied.error || "De\u011Fi\u015Fiklik uygulanamad\u0131." });
    }
    let roadmapRegenerated = false;
    if (applied.shouldRegenerateRoadmap && applied.team.status === "approved") {
      const studentsById = new Map(store.students.map((s) => [s.id, s]));
      const roadmap = await generateTeamRoadmap({
        team: applied.team,
        studentsById,
        competitionName: applied.competitionNameOverride || applied.team.roadmap?.competition_name || applied.team.track,
        category: applied.team.roadmap?.category || applied.team.grade_band,
        customNotes: applied.customNotesOverride
      });
      applied.team.roadmap = roadmap;
      applied.team.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      roadmapRegenerated = true;
    }
    const undoId = `undo_${crypto7.randomBytes(5).toString("hex")}`;
    undoEntries.set(undoId, {
      id: undoId,
      userId: user.id,
      teamId: applied.team.id,
      previousTeamSnapshot: applied.previousTeamSnapshot,
      previousUnmatchedIds,
      createdAt: Date.now()
    });
    if (undoEntries.size > 30) {
      const oldestKey = undoEntries.keys().next().value;
      if (oldestKey) undoEntries.delete(oldestKey);
    }
    const sessionId = typeof req.body?.session_id === "string" ? req.body.session_id : "";
    const messageId = typeof req.body?.message_id === "string" ? req.body.message_id : "";
    if (sessionId) {
      const session = store.chat_sessions.find(
        (s) => s.id === sessionId && s.user_id === user.id
      );
      if (session) {
        const msg = session.messages.find((m) => m.id === messageId);
        if (msg) msg.proposal_status = "accepted";
        session.messages.push({
          id: `sys_${crypto7.randomBytes(4).toString("hex")}`,
          role: "assistant",
          content: roadmapRegenerated ? `De\u011Fi\u015Fiklik uyguland\u0131 ve yol haritas\u0131 yeni proje bilgilerine g\xF6re g\xFCncellendi: ${proposal.summary}` : `De\u011Fi\u015Fiklik uyguland\u0131: ${proposal.summary}`,
          created_at: (/* @__PURE__ */ new Date()).toISOString()
        });
        session.updated_at = (/* @__PURE__ */ new Date()).toISOString();
      }
    }
    saveStore(store);
    const viewMode = req.body?.view === "anon" || req.body?.view === "local" ? req.body.view : "masked";
    res.json({
      ok: true,
      undoId,
      roadmapRegenerated,
      ...buildTeamViews(viewMode, user)
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "De\u011Fi\u015Fiklik uygulanamad\u0131." });
  }
});
app.post("/api/assistant/undo", requireStaffOrAdmin, (req, res) => {
  const undoId = String(req.body?.undoId || "").trim();
  const entry = undoEntries.get(undoId);
  if (!entry) {
    return res.status(404).json({ error: "Geri al\u0131nacak de\u011Fi\u015Fiklik bulunamad\u0131 veya s\xFCresi doldu." });
  }
  if (entry.userId !== req.staffUser.id && req.staffUser.role !== "admin") {
    return res.status(403).json({ error: "Bu de\u011Fi\u015Fikli\u011Fi geri alma yetkiniz yok." });
  }
  const store = getStore();
  const idx = store.teams.findIndex((t) => t.id === entry.teamId);
  if (idx !== -1) {
    store.teams[idx] = entry.previousTeamSnapshot;
  }
  store.unmatched_student_ids = entry.previousUnmatchedIds;
  undoEntries.delete(undoId);
  saveStore(store);
  const viewMode = req.body?.view === "anon" || req.body?.view === "local" ? req.body.view : "masked";
  res.json({
    ok: true,
    ...buildTeamViews(viewMode, req.staffUser)
  });
});
app.post("/api/data/clear-students", requireAdmin, (req, res) => {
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
app.post("/api/data/reset-rules", requireAdmin, (_req, res) => {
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
  const distDir = path5.resolve(process.cwd(), "dist");
  const serveStatic = isProduction || fs4.existsSync(path5.join(distDir, "index.html"));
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
      res.sendFile(path5.join(distDir, "index.html"));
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
