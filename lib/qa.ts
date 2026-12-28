import { createHash } from "node:crypto";
import { getCachedExplain, saveCachedExplain } from "./cache";
import { query } from "./db";
import type { AskRequest, AskResponse } from "./contracts";
import {
  chunkEmbeddingsReady,
  embedQuestion,
  loadOrCreateChunkEmbeddings,
  rankChunksByEmbedding,
} from "./embeddings";
import {
  languageHasScript,
  outputLanguage,
  parseOutputLanguage,
  summaryHasUnexpectedDevanagari,
  summaryNeedsRewrite,
} from "./languages";
import { cleanUserFacingText } from "./script-clean";
import { shareInflight } from "./inflight";
import { createHindiChatCompletion } from "./sarvam";
import { LONG_BOOK_ASK_CHARS, safeJsonParse } from "./text-utils";
import { uiCopy } from "./ui-copy";

export const QA_TIER1_CHARS = LONG_BOOK_ASK_CHARS;
export const QA_CHUNK_CHARS = 800;
export const QA_CHUNK_OVERLAP = 160;
export const QA_TOP_CHUNKS = 4;
export const QA_EXPLAIN_WINDOW = 4_000;

type MemoryChunks = Map<string, string[]>;
type ExplainCacheValue = { answer: string; quote: string; found: boolean };

const globalChunks = globalThis as typeof globalThis & {
  __pustakChunks?: MemoryChunks;
  __pustakExplain?: Map<string, ExplainCacheValue>;
};

function memoryChunks(): MemoryChunks {
  globalChunks.__pustakChunks ??= new Map();
  return globalChunks.__pustakChunks;
}

function memoryExplain(): Map<string, ExplainCacheValue> {
  globalChunks.__pustakExplain ??= new Map();
  return globalChunks.__pustakExplain;
}

export function chooseQaTier(text: string): 1 | 2 {
  return text.length <= QA_TIER1_CHARS ? 1 : 2;
}

export function splitOverlappingChunks(
  text: string,
  size = QA_CHUNK_CHARS,
  overlap = QA_CHUNK_OVERLAP,
): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return [];
  }
  if (normalized.length <= size) {
    return [normalized];
  }

  const chunks: string[] = [];
  let start = 0;
  while (start < normalized.length) {
    const end = Math.min(normalized.length, start + size);
    chunks.push(normalized.slice(start, end).trim());
    if (end >= normalized.length) {
      break;
    }
    start = Math.max(end - overlap, start + 1);
  }
  return chunks.filter((chunk) => chunk.length > 0);
}

const DEVANAGARI_VOWELS: Record<string, string> = {
  "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ऋ": "ri",
  "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o", "ॲ": "a",
};

const DEVANAGARI_MATRAS: Record<string, string> = {
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "ृ": "ri",
  "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o", "ॅ": "a",
  "ं": "n", "ँ": "n", "ः": "h",
};

const DEVANAGARI_CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "n",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "f", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "ळ": "l", "व": "v",
  "श": "sh", "ष": "sh", "स": "s", "ह": "h",
  "क़": "k", "ख़": "kh", "ग़": "g", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f",
};

export function transliterateDevanagariToLatin(input: string): string {
  const chars = Array.from(input);
  let out = "";
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i] ?? "";
    const next = chars[i + 1] ?? "";
    const combined = next === "़" ? `${ch}${next}` : ch;
    if (combined.length === 2) {
      i += 1;
    }
    const after = chars[i + 1] ?? "";
    if (DEVANAGARI_CONSONANTS[combined]) {
      out += DEVANAGARI_CONSONANTS[combined];
      if (after === "्") {
        i += 1;
      } else if (DEVANAGARI_MATRAS[after]) {
        out += DEVANAGARI_MATRAS[after];
        i += 1;
      } else if (after && (DEVANAGARI_CONSONANTS[after] || DEVANAGARI_VOWELS[after])) {
        out += "a";
      }
      continue;
    }
    if (DEVANAGARI_VOWELS[combined]) {
      out += DEVANAGARI_VOWELS[combined];
      continue;
    }
    if (DEVANAGARI_MATRAS[combined]) {
      out += DEVANAGARI_MATRAS[combined];
      continue;
    }
    out += combined;
  }
  return out;
}

function phoneticSkeleton(latinToken: string): string {
  return latinToken
    .toLowerCase()
    .replace(/ph/g, "f")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/bh/g, "b")
    .replace(/sh/g, "s")
    .replace(/ck/g, "k")
    .replace(/c(?=[eiy])/g, "s")
    .replace(/c/g, "k")
    .replace(/v/g, "w")
    .replace(/[aeiouy]+/g, "")
    .replace(/(.)\1+/g, "$1");
}

function tokenize(text: string): string[] {
  const base = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);

  const out: string[] = [];
  for (const token of base) {
    out.push(token);
    if (/[\u0900-\u097F]/.test(token)) {
      const latin = transliterateDevanagariToLatin(token).replace(/[^a-z0-9]/g, "");
      if (latin.length >= 3) {
        out.push(latin);
        const skel = phoneticSkeleton(latin);
        if (skel.length >= 3) {
          out.push(`ph:${skel}`);
        }
      }
    } else if (/^[a-z]{4,}$/.test(token)) {
      const skel = phoneticSkeleton(token);
      if (skel.length >= 3) {
        out.push(`ph:${skel}`);
      }
    }
  }
  return out;
}

export function rankChunksBm25(question: string, chunks: string[], topN = QA_TOP_CHUNKS): string[] {
  if (chunks.length === 0) {
    return [];
  }

  const queryTokens = tokenize(question);
  const docs = chunks.map((chunk) => tokenize(chunk));
  const avgLen = docs.reduce((sum, doc) => sum + doc.length, 0) / docs.length || 1;
  const df = new Map<string, number>();

  for (const doc of docs) {
    for (const token of new Set(doc)) {
      df.set(token, (df.get(token) ?? 0) + 1);
    }
  }

  const k1 = 1.2;
  const b = 0.75;
  const scored = docs.map((doc, index) => {
    const tf = new Map<string, number>();
    for (const token of doc) {
      tf.set(token, (tf.get(token) ?? 0) + 1);
    }
    let score = 0;
    for (const token of queryTokens) {
      const freq = tf.get(token) ?? 0;
      if (freq === 0) {
        continue;
      }
      const docFreq = df.get(token) ?? 0;
      const idf = Math.log(1 + (docs.length - docFreq + 0.5) / (docFreq + 0.5));
      const denom = freq + k1 * (1 - b + b * (doc.length / avgLen));
      score += idf * ((freq * (k1 + 1)) / denom);
    }
    return { index, score };
  });

  return scored
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, topN)
    .map((item) => chunks[item.index] ?? "")
    .filter((chunk) => chunk.length > 0);
}

async function loadOrStoreChunks(fileHash: string, text: string): Promise<string[]> {
  const { storedExtractedTextMatches } = await import("./book-cache");
  const canPersist = await storedExtractedTextMatches(fileHash, text);
  if (!canPersist) {
    return splitOverlappingChunks(text);
  }

  const existing = await query<{ text: string }>(
    "SELECT text FROM book_chunks WHERE file_hash = $1 ORDER BY chunk_index ASC",
    [fileHash],
  );
  if (existing && existing.length > 0) {
    return existing.map((row) => row.text);
  }

  const cached = memoryChunks().get(fileHash);
  if (cached && cached.length > 0) {
    return cached;
  }

  const chunks = splitOverlappingChunks(text);
  memoryChunks().set(fileHash, chunks);

  for (const [index, chunk] of chunks.entries()) {
    await query(
      `INSERT INTO book_chunks (file_hash, chunk_index, text)
       VALUES ($1, $2, $3)
       ON CONFLICT (file_hash, chunk_index) DO NOTHING`,
      [fileHash, index, chunk],
    );
  }

  return chunks;
}

function windowAroundIndex(text: string, index: number, window: number): string {
  const start = Math.max(0, index - Math.floor(window / 3));
  return text.slice(start, Math.min(text.length, start + window));
}

function indexIgnoringSpace(text: string, quote: string): number {
  const needle = quote.replace(/\s+/g, " ").trim();
  if (!needle) {
    return -1;
  }
  const exact = text.indexOf(quote.trim());
  if (exact >= 0) {
    return exact;
  }

  let textIndex = 0;
  while (textIndex < text.length) {
    while (textIndex < text.length && /\s/.test(text[textIndex] ?? "")) {
      textIndex += 1;
    }
    let cursor = textIndex;
    let needleIndex = 0;
    while (cursor < text.length && needleIndex < needle.length) {
      const textChar = text[cursor] ?? "";
      const needleChar = needle[needleIndex] ?? "";
      if (/\s/.test(textChar) && needleChar === " ") {
        while (cursor < text.length && /\s/.test(text[cursor] ?? "")) {
          cursor += 1;
        }
        needleIndex += 1;
        continue;
      }
      if (textChar !== needleChar) {
        break;
      }
      cursor += 1;
      needleIndex += 1;
    }
    if (needleIndex >= needle.length) {
      return textIndex;
    }
    textIndex += 1;
  }
  return -1;
}

export function contextAroundQuote(text: string, quote: string, window = QA_EXPLAIN_WINDOW): string {
  const needle = quote.trim();
  if (!needle) {
    return text.slice(0, window);
  }
  const index = indexIgnoringSpace(text, needle);
  if (index >= 0) {
    return windowAroundIndex(text, index, window);
  }

  const words = needle.split(/\s+/).filter((word) => word.length > 1);
  let bestIndex = -1;
  let bestScore = 0;
  for (const word of words) {
    let from = 0;
    while (from < text.length) {
      const found = text.indexOf(word, from);
      if (found < 0) {
        break;
      }
      const region = text.slice(Math.max(0, found - Math.floor(window / 3)), Math.min(text.length, found + window));
      const score = words.filter((item) => region.includes(item)).length;
      if (score > bestScore || (score === bestScore && (bestIndex < 0 || found < bestIndex))) {
        bestScore = score;
        bestIndex = found;
      }
      from = found + word.length;
    }
  }
  if (bestIndex >= 0 && bestScore > 0) {
    return windowAroundIndex(text, bestIndex, window);
  }

  const chunks = splitOverlappingChunks(text);
  const best = rankChunksBm25(needle, chunks, 1)[0];
  if (best) {
    const wordHit = words
      .map((word) => best.indexOf(word))
      .filter((index) => index >= 0)
      .sort((left, right) => left - right)[0];
    const probeStart = wordHit ?? 0;
    const probe = best.slice(probeStart, Math.min(best.length, probeStart + 80));
    const chunkIndex = text.indexOf(probe);
    if (chunkIndex >= 0) {
      return windowAroundIndex(text, chunkIndex, window);
    }
    return best.slice(0, Math.min(best.length, window));
  }
  return text.slice(0, Math.min(text.length, window));
}

async function rankLongBookChunks(
  fileHash: string,
  question: string,
  chunks: string[],
): Promise<string[]> {
  const vectors = await loadOrCreateChunkEmbeddings(fileHash, chunks);
  if (vectors) {
    const queryVector = await embedQuestion(question);
    if (queryVector) {
      const ranked = rankChunksByEmbedding(queryVector, chunks, vectors, QA_TOP_CHUNKS);
      if (ranked.length > 0) {
        return ranked;
      }
    }
  }
  return rankChunksBm25(question, chunks);
}

type QaJson = {
  answer?: string;
  quote?: string;
  found?: boolean;
};

export function parseQaJson(raw: string): { answer: string; quote: string; found: boolean } | null {
  const parsed = safeJsonParse<QaJson>(raw);
  if (!parsed || typeof parsed.answer !== "string" || !parsed.answer.trim()) {
    return null;
  }
  return {
    answer: parsed.answer.trim(),
    quote: typeof parsed.quote === "string" ? parsed.quote.trim() : "",
    found: parsed.found !== false,
  };
}

function shortSystem(languageRaw?: string): string {
  const lang = outputLanguage(languageRaw);
  return [
    "Answer only from the book text.",
    'Return JSON only: {"answer":"...","quote":"...","found":true}.',
    `Write a fuller, helpful, well-grounded answer in 2 to 3 concise sentences in ${lang.englishName} (${lang.nativeName}), using the native script (never a terse 4-5 word stub).`,
    "Carefully match transliterated names of people and places across scripts (for example, Hindi names like 'नेदरफील्ड पार्क', 'बिंगली', 'बेनेट' refer to English 'Netherfield Park', 'Bingley', 'Bennet') and read across consecutive dialogue lines to find the exact person, place, or fact asked.",
    "When the book text answers the question (directly or clearly from the described events), set found to true, directly state the exact name or fact from the text, and copy one complete exact verbatim supporting sentence from the book text into quote.",
    "Keep quote verbatim in the exact original language and script of the book text; never translate quote, and always end quote at a complete sentence boundary.",
    `Only set found to false when the book text genuinely does not contain the answer; in that case leave quote empty and say clearly in ${lang.englishName} that the book does not contain the answer.`,
    `Write the answer field in ${lang.nativeName} script only. Transliterate names and culture terms. Do not mix in Devanagari unless the language itself uses Devanagari.`,
    "Do not invent facts or quotes.",
  ].join(" ");
}

function explainSystem(languageRaw?: string, retry = false): string {
  const lang = outputLanguage(languageRaw);
  return [
    "Explain the previous answer using only the book text.",
    'Return JSON only: {"answer":"...","quote":"...","found":true}.',
    `Write a longer explanation of 5 to 8 sentences in ${lang.englishName} (${lang.nativeName}), using the native script.`,
    "Add the surrounding events, who did what, and why it matters.",
    "Do not repeat the previous short answer unchanged.",
    retry
      ? "The last reply copied the short answer. Write at least five new sentences and do not copy that short answer."
      : "",
    "When the book text answers the question, set found to true and copy a short exact verbatim sentence from the book text into quote.",
    "Keep quote verbatim in the exact original language and script of the book text; never translate quote.",
    `Only set found to false when the book text genuinely does not contain the answer; in that case leave quote empty and say clearly in ${lang.englishName} that the book does not contain the answer.`,
    `Write the answer field in ${lang.nativeName} script only. Transliterate names and culture terms. Do not mix in Devanagari unless the language itself uses Devanagari.`,
    "Do not invent facts or quotes.",
  ]
    .filter(Boolean)
    .join(" ");
}

const STOP_HINT_TOKENS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "what", "why", "who", "how", "when", "where", "does", "did", "was", "were", "are", "has", "have", "had", "into", "about",
  "क्या", "क्यों", "कैसे", "कहाँ", "कौन", "कब", "किसने", "किसे", "का", "की", "के", "को", "में", "पर", "से", "ने", "और", "या", "है", "हैं", "था", "थे", "थी", "यह", "वह", "इस", "उस", "एक", "तो", "भी", "ही", "नहीं", "लिए", "कर", "दिया", "गया", "हुआ", "हुई",
]);

function stripOuterQuotes(value: string): string {
  return value.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim();
}

function normalizeForLooseMatch(text: string): string {
  return text
    .replace(/[\s\u00A0]+/g, " ")
    .replace(/[“”"'‘’`.,!?;:()[\]{}।॥\-\u2013\u2014]+/g, "")
    .trim()
    .toLowerCase();
}

export function verifyQuoteInSource(quote: string, source: string): string {
  const cleaned = stripOuterQuotes(quote);
  if (!cleaned || cleaned.length < 4) {
    return "";
  }
  const exactIndex = source.indexOf(cleaned);
  if (exactIndex >= 0) {
    return source.slice(exactIndex, exactIndex + cleaned.length).trim();
  }
  const looseIndex = indexIgnoringSpace(source, cleaned);
  if (looseIndex >= 0) {
    const targetLen = cleaned.replace(/\s+/g, " ").length;
    let cursor = looseIndex;
    let matched = 0;
    while (cursor < source.length && matched < targetLen) {
      if (/\s/.test(source[cursor] ?? "")) {
        while (cursor < source.length && /\s/.test(source[cursor] ?? "")) {
          cursor += 1;
        }
        matched += 1;
      } else {
        cursor += 1;
        matched += 1;
      }
    }
    return source.slice(looseIndex, cursor).trim();
  }
  const needleLoose = normalizeForLooseMatch(cleaned);
  if (needleLoose.length >= 10) {
    const sentences = splitSourceSentences(source);
    for (const sentence of sentences) {
      if (normalizeForLooseMatch(sentence).includes(needleLoose)) {
        return sentence;
      }
    }
  }
  return "";
}

const ABBR_DOT_TOKEN = "\uE000";
const ABBR_PATTERN = /\b(Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr)\./gi;

function protectAbbreviations(text: string): string {
  return text.replace(ABBR_PATTERN, `$1${ABBR_DOT_TOKEN}`);
}

function restoreAbbreviations(text: string): string {
  return text.replaceAll(ABBR_DOT_TOKEN, ".");
}

function splitSourceSentences(source: string): string[] {
  const normalized = source.replace(/\r\n/g, "\n");
  const lines = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^\[Page\s+\d+\]$/i.test(line));
  const sentences: string[] = [];
  for (const line of lines) {
    const parts = protectAbbreviations(line)
      .split(/(?<=[।॥.?!])\s+/)
      .map((part) => restoreAbbreviations(part).trim())
      .filter((part) => part.length >= 12);
    if (parts.length > 0) {
      sentences.push(...parts);
    } else if (line.length >= 12) {
      sentences.push(line);
    }
  }
  return sentences;
}

export function findSupportingSentence(source: string, hints: string[]): string {
  const sentences = splitSourceSentences(source);
  if (sentences.length === 0) {
    return "";
  }
  const hintTokens = new Set<string>();
  const translitEntityTokens = new Set<string>();
  for (const hint of hints) {
    const rawWords = hint
      .toLowerCase()
      .split(/[^\p{L}\p{M}\p{N}]+/u)
      .map((w) => w.trim())
      .filter((w) => w.length > 1 && !STOP_HINT_TOKENS.has(w));
    for (const word of rawWords) {
      if (/[\u0900-\u097F]/.test(word)) {
        const latin = transliterateDevanagariToLatin(word).replace(/[^a-z0-9]/g, "");
        if (latin.length >= 4) {
          translitEntityTokens.add(latin);
          const skel = phoneticSkeleton(latin);
          if (skel.length >= 3) {
            translitEntityTokens.add(`ph:${skel}`);
          }
        }
      }
    }
    for (const token of tokenize(hint)) {
      if (!STOP_HINT_TOKENS.has(token)) {
        hintTokens.add(token);
      }
    }
  }
  if (hintTokens.size === 0) {
    return "";
  }

  let bestSentence = "";
  let bestScore = 0;
  let bestShared = 0;
  for (const sentence of sentences) {
    const sentTokens = new Set(tokenize(sentence));
    let shared = 0;
    let longestShared = 0;
    let entityBoost = 0;
    for (const token of hintTokens) {
      if (sentTokens.has(token)) {
        shared += 1;
        if (token.length > longestShared) {
          longestShared = token.length;
        }
        if (translitEntityTokens.has(token)) {
          entityBoost += 3.5;
        }
      }
    }
    if (shared === 0) {
      continue;
    }
    const minNeeded = hintTokens.size <= 2 ? 1 : 2;
    if (shared < minNeeded) {
      continue;
    }
    if (shared === 1 && longestShared < 4) {
      continue;
    }
    const ratio = shared / Math.min(sentTokens.size || 1, hintTokens.size);
    const score = shared * 2 + ratio + entityBoost;
    if (score > bestScore || (score === bestScore && shared > bestShared)) {
      bestScore = score;
      bestShared = shared;
      bestSentence = sentence;
    }
  }
  return bestSentence;
}

export function looksLikeNotFoundAnswer(answer: string, languageRaw?: string): boolean {
  const trimmed = answer.trim();
  if (!trimmed) {
    return true;
  }
  const id = parseOutputLanguage(languageRaw);
  const localized = uiCopy(id).answerNotInBook.trim();
  if (localized && (trimmed === localized || trimmed.includes(localized))) {
    return true;
  }
  if (/(does not contain|not found in|not mentioned in|no mention of|cannot be answered from)/i.test(trimmed)) {
    return true;
  }
  if (
    /(इस किताब में.*नहीं मिला|किताब में.*उल्लेख नहीं|पुस्तक में.*उल्लेख नहीं|पाठ में.*जानकारी नहीं|उत्तर नहीं मिला|नहीं दिया गया है)/.test(trimmed)
  ) {
    return true;
  }
  return false;
}

export function trimQuoteCleanly(quote: string, maxChars = 260): string {
  const clean = quote.replace(/\s+/g, " ").trim();
  if (!clean || clean.length <= maxChars) {
    return clean;
  }
  const slice = protectAbbreviations(clean.slice(0, maxChars));
  const sentenceEnd = Math.max(
    slice.lastIndexOf("।"),
    slice.lastIndexOf("॥"),
    slice.lastIndexOf("."),
    slice.lastIndexOf("!"),
    slice.lastIndexOf("?"),
  );
  if (sentenceEnd >= Math.floor(maxChars * 0.45)) {
    return restoreAbbreviations(slice.slice(0, sentenceEnd + 1)).trim();
  }
  const wordEnd = slice.lastIndexOf(" ");
  if (wordEnd >= Math.floor(maxChars * 0.5)) {
    return `${restoreAbbreviations(slice.slice(0, wordEnd)).trim()}...`;
  }
  return restoreAbbreviations(slice).trim();
}

export function normalizeQaResult(
  parsed: { answer: string; quote: string; found: boolean },
  context: string,
  languageRaw: string | undefined,
  question: string,
): { answer: string; quote: string; found: boolean } {
  const id = parseOutputLanguage(languageRaw);
  const notFoundText = uiCopy(id).answerNotInBook;
  const answer = parsed.answer.trim();
  const rawQuote = stripOuterQuotes(parsed.quote);
  const verifiedQuote = verifyQuoteInSource(rawQuote, context);
  const looksNotFound = looksLikeNotFoundAnswer(answer, id);

  if (!parsed.found) {
    if (verifiedQuote && !looksNotFound) {
      return { answer, quote: trimQuoteCleanly(verifiedQuote), found: true };
    }
    return { answer: notFoundText, quote: "", found: false };
  }

  if (!verifiedQuote && looksNotFound) {
    return { answer: notFoundText, quote: "", found: false };
  }

  if (verifiedQuote) {
    return { answer, quote: trimQuoteCleanly(verifiedQuote), found: true };
  }

  const hints = rawQuote ? [rawQuote, answer, question] : [answer, question];
  const recovered = findSupportingSentence(context, hints);
  return { answer, quote: trimQuoteCleanly(recovered), found: true };
}

function characterSystem(languageRaw?: string, characterName?: string): string {
  const lang = outputLanguage(languageRaw);
  const who = characterName?.trim()
    ? characterName.trim()
    : "the main protagonist of the provided excerpt";
  return [
    `Roleplay warmly in first person as ${who}, speaking directly to the reader.`,
    "STRICT SPOILER-FREE RULE: Answer strictly using only the provided Book text excerpt. Never mention or hint at events beyond the excerpt.",
    'Return JSON only: {"answer":"...","quote":"...","found":true}.',
    `Write the answer field in natural conversational ${lang.englishName} (${lang.nativeName}), using ${lang.nativeName} script only. Do not mix in Devanagari unless the language itself uses Devanagari.`,
    "Copy one short exact verbatim supporting sentence from the Book text into quote, keeping the quote in the exact original language and script of the Book text; never translate quote.",
    `Only set found to false if the excerpt gives no clue to respond in character; in that case leave quote empty and say clearly in ${lang.englishName} that the book does not contain the answer.`,
    "Do not invent facts or quotes.",
  ].join(" ");
}

export function spoilerSafeExcerpt(text: string, readingProgress?: number): string {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    return "";
  }
  if (
    readingProgress === undefined ||
    !Number.isFinite(readingProgress) ||
    readingProgress >= 95
  ) {
    return normalized;
  }
  const pct = Math.max(10, Math.min(95, readingProgress));
  const targetLen = Math.max(1200, Math.round(normalized.length * (pct / 100)));
  if (targetLen >= normalized.length) {
    return normalized;
  }
  const window = normalized.slice(0, targetLen);
  const lastEnd = Math.max(
    window.lastIndexOf("।"),
    window.lastIndexOf("."),
    window.lastIndexOf("?"),
    window.lastIndexOf("!"),
    window.lastIndexOf("\n"),
  );
  if (lastEnd >= Math.floor(targetLen * 0.55)) {
    return window.slice(0, lastEnd + 1).trim();
  }
  const lastSpace = window.lastIndexOf(" ");
  if (lastSpace >= Math.floor(targetLen * 0.65)) {
    return window.slice(0, lastSpace).trim();
  }
  return window.trim();
}

function progressBucket(readingProgress?: number): string {
  if (readingProgress === undefined || !Number.isFinite(readingProgress)) {
    return "100";
  }
  const pct = Math.max(10, Math.min(100, Math.round(readingProgress)));
  return String(Math.min(100, Math.ceil(pct / 10) * 10));
}

function askCacheKey(request: AskRequest, language: string, mode: "short" | "explain" | "character"): string {
  const parts = [
    request.fileHash,
    language,
    request.question,
    request.previousQuestion ?? "",
    request.previousAnswer ?? "",
    request.previousQuote ?? "",
  ];
  if (mode === "short") {
    parts.unshift("short:v2");
  } else if (mode === "character") {
    parts.unshift("character", (request.characterName ?? "").trim().toLowerCase(), progressBucket(request.readingProgress));
  }
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}

function isLongerExplanation(answer: string, previousAnswer?: string): boolean {
  const next = answer.trim();
  const previous = previousAnswer?.trim() ?? "";
  if (!next) {
    return false;
  }
  if (!previous) {
    return next.length > 0;
  }
  return next !== previous && next.length > previous.length;
}

export async function readCachedAskAnswer(request: AskRequest): Promise<AskResponse | null> {
  const language = parseOutputLanguage(request.language);
  const mode = request.mode === "explain" ? "explain" : request.mode === "character" ? "character" : "short";
  const key = askCacheKey(request, language, mode);
  const memory = memoryExplain().get(key);
  const stored = memory ?? (await getCachedExplain(key));
  if (!stored) {
    return null;
  }
  const context = mode === "character" ? spoilerSafeExcerpt(request.text, request.readingProgress) : request.text;
  const normalized = normalizeQaResult(stored, context, language, request.question);
  memoryExplain().set(key, normalized);
  return {
    ...normalized,
    answer: normalized.found ? presentAskAnswer(normalized.answer, language, context) : normalized.answer,
    tier: chooseQaTier(request.text),
  };
}

function presentAskAnswer(answer: string, language: string, sourceText: string): string {
  const id = parseOutputLanguage(language);
  if (!summaryNeedsRewrite(answer, id, sourceText) && languageHasScript(answer, id)) {
    return answer;
  }
  return cleanUserFacingText(answer, id, sourceText);
}

async function writeAskCache(
  request: AskRequest,
  language: string,
  mode: "short" | "explain" | "character",
  value: ExplainCacheValue,
): Promise<void> {
  const key = askCacheKey(request, language, mode);
  memoryExplain().set(key, value);
  await saveCachedExplain(key, value);
}

async function completeAsk(
  request: AskRequest,
  language: string,
  mode: "short" | "explain" | "character",
  context: string,
  retry: boolean,
): Promise<{ answer: string; quote: string; found: boolean }> {
  const followUp =
    mode === "explain" && request.previousQuestion && request.previousAnswer
      ? `\nPrevious question: ${request.previousQuestion}\nPrevious short answer: ${request.previousAnswer}\nWrite a longer explanation of that answer.`
      : "";

  const system =
    mode === "explain"
      ? explainSystem(language, retry)
      : mode === "character"
        ? characterSystem(language, request.characterName)
        : shortSystem(language);

  const raw = await createHindiChatCompletion({
    system,
    user: `Mode: ${mode}\nQuestion: ${request.question}${followUp}\n\nBook text:\n${context}`,
    maxTokens: mode === "explain" ? 900 : 450,
    jsonObject: true,
    errorMessage: "Could not answer from the book.",
  });

  const parsed = parseQaJson(raw);
  if (!parsed) {
    throw new Error("Sarvam returned an answer that could not be read.");
  }
  return parsed;
}

export async function prepareBookForAsk(
  fileHash: string,
  text: string,
): Promise<{ ready: boolean; needed: boolean }> {
  if (chooseQaTier(text) === 1) {
    return { ready: true, needed: false };
  }
  return shareInflight(`prepare:${fileHash}`, async () => {
    const chunks = await loadOrStoreChunks(fileHash, text);
    if (await chunkEmbeddingsReady(fileHash, chunks.length)) {
      return { ready: true, needed: true };
    }
    const vectors = await loadOrCreateChunkEmbeddings(fileHash, chunks);
    return { ready: Boolean(vectors) || chunks.length > 0, needed: true };
  });
}

export async function bookAskPrepared(fileHash: string, text: string): Promise<boolean> {
  if (chooseQaTier(text) === 1) {
    return true;
  }
  const chunks = await loadOrStoreChunks(fileHash, text);
  return chunkEmbeddingsReady(fileHash, chunks.length);
}

export async function askBook(request: AskRequest): Promise<AskResponse> {
  const language = parseOutputLanguage(request.language);
  const mode = request.mode === "explain" ? "explain" : request.mode === "character" ? "character" : "short";
  const tier = chooseQaTier(request.text);

  const cached = await readCachedAskAnswer({ ...request, mode });
  if (cached) {
    return cached;
  }

  let context =
    mode === "character"
      ? spoilerSafeExcerpt(request.text, request.readingProgress)
      : request.text;

  if (mode === "explain" && request.previousQuote) {
    context = contextAroundQuote(request.text, request.previousQuote);
  } else if (tier === 2) {
    const baseText = context;
    const chunks =
      mode === "character"
        ? splitOverlappingChunks(baseText)
        : await loadOrStoreChunks(request.fileHash, request.text);
    context =
      mode === "character"
        ? rankChunksBm25(request.question, chunks).join("\n\n") || baseText.slice(0, QA_EXPLAIN_WINDOW)
        : (await rankLongBookChunks(request.fileHash, request.question, chunks)).join("\n\n");
  } else if (mode === "explain" && request.text.length > QA_EXPLAIN_WINDOW) {
    const chunks = splitOverlappingChunks(request.text);
    context = rankChunksBm25(request.question, chunks).join("\n\n") || request.text.slice(0, QA_EXPLAIN_WINDOW);
  } else if (mode === "character" && context.length > QA_EXPLAIN_WINDOW * 3) {
    const chunks = splitOverlappingChunks(context);
    context = rankChunksBm25(request.question, chunks).join("\n\n") || context.slice(0, QA_EXPLAIN_WINDOW * 3);
  }

  return shareInflight(`ask:${askCacheKey(request, language, mode)}`, async () => {
    const again = await readCachedAskAnswer({ ...request, mode });
    if (again) {
      return again;
    }

    let parsed = await completeAsk(request, language, mode, context, false);
    if (mode === "explain" && parsed.found && !isLongerExplanation(parsed.answer, request.previousAnswer)) {
      parsed = await completeAsk(request, language, mode, context, true);
    }
    if (parsed.found && summaryHasUnexpectedDevanagari(parsed.answer, language)) {
      parsed = await completeAsk(request, language, mode, context, true);
    }
    const normalized = normalizeQaResult(parsed, context, language, request.question);
    const finalValue: ExplainCacheValue = {
      ...normalized,
      answer: normalized.found ? presentAskAnswer(normalized.answer, language, context) : normalized.answer,
    };

    if (mode !== "explain" || !finalValue.found || isLongerExplanation(finalValue.answer, request.previousAnswer)) {
      await writeAskCache(request, language, mode, finalValue);
    }

    return { ...finalValue, tier };
  });
}

export function clearQaChunks(fileHash: string): void {
  memoryChunks().delete(fileHash);
}

export function resetQaMemoryForTests(): void {
  memoryChunks().clear();
  memoryExplain().clear();
}
