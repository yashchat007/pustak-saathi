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

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length > 1);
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
    `Write the answer in short ${lang.englishName} (${lang.nativeName}), using the native script.`,
    "quote must be an exact source quote from the book.",
    `If the book does not contain the answer, set found to false, leave quote empty, and say clearly in ${lang.englishName} that the book does not contain the answer.`,
    `Write the answer in ${lang.nativeName} script only. Transliterate names and culture terms. Do not mix in Devanagari unless the language itself uses Devanagari.`,
    "Do not invent facts.",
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
    "quote must be an exact source quote from the book.",
    `If the book does not contain the answer, set found to false, leave quote empty, and say clearly in ${lang.englishName} that the book does not contain the answer.`,
    `Write the explanation in ${lang.nativeName} script only. Transliterate names and culture terms. Do not mix in Devanagari unless the language itself uses Devanagari.`,
    "Do not invent facts.",
  ]
    .filter(Boolean)
    .join(" ");
}

function askCacheKey(request: AskRequest, language: string, mode: "short" | "explain"): string {
  const parts = [
    request.fileHash,
    language,
    request.question,
    request.previousQuestion ?? "",
    request.previousAnswer ?? "",
    request.previousQuote ?? "",
  ];
  if (mode === "short") {
    parts.unshift("short");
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
  const mode = request.mode === "explain" ? "explain" : "short";
  const key = askCacheKey(request, language, mode);
  const memory = memoryExplain().get(key);
  const stored = memory ?? (await getCachedExplain(key));
  if (!stored) {
    return null;
  }
  memoryExplain().set(key, stored);
  return {
    ...stored,
    answer: presentAskAnswer(stored.answer, language, request.text),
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
  mode: "short" | "explain",
  value: ExplainCacheValue,
): Promise<void> {
  const key = askCacheKey(request, language, mode);
  memoryExplain().set(key, value);
  await saveCachedExplain(key, value);
}

async function completeAsk(
  request: AskRequest,
  language: string,
  mode: "short" | "explain",
  context: string,
  retry: boolean,
): Promise<{ answer: string; quote: string; found: boolean }> {
  const followUp =
    mode === "explain" && request.previousQuestion && request.previousAnswer
      ? `\nPrevious question: ${request.previousQuestion}\nPrevious short answer: ${request.previousAnswer}\nWrite a longer explanation of that answer.`
      : "";

  const raw = await createHindiChatCompletion({
    system: mode === "explain" ? explainSystem(language, retry) : shortSystem(language),
    user: `Mode: ${mode}\nQuestion: ${request.question}${followUp}\n\nBook text:\n${context}`,
    maxTokens: mode === "explain" ? 900 : 400,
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
  const mode = request.mode === "explain" ? "explain" : "short";
  const tier = chooseQaTier(request.text);

  const cached = await readCachedAskAnswer({ ...request, mode });
  if (cached) {
    return cached;
  }

  let context = request.text;

  if (mode === "explain" && request.previousQuote) {
    context = contextAroundQuote(request.text, request.previousQuote);
  } else if (tier === 2) {
    const chunks = await loadOrStoreChunks(request.fileHash, request.text);
    context = (await rankLongBookChunks(request.fileHash, request.question, chunks)).join("\n\n");
  } else if (mode === "explain" && request.text.length > QA_EXPLAIN_WINDOW) {
    const chunks = splitOverlappingChunks(request.text);
    context = rankChunksBm25(request.question, chunks).join("\n\n") || request.text.slice(0, QA_EXPLAIN_WINDOW);
  }

  return shareInflight(`ask:${askCacheKey(request, language, mode)}`, async () => {
    const again = await readCachedAskAnswer({ ...request, mode });
    if (again) {
      return again;
    }

    let parsed = await completeAsk(request, language, mode, context, false);
    if (mode === "explain" && !isLongerExplanation(parsed.answer, request.previousAnswer)) {
      parsed = await completeAsk(request, language, mode, context, true);
    }
    if (summaryHasUnexpectedDevanagari(parsed.answer, language)) {
      parsed = await completeAsk(request, language, mode, context, true);
    }
    parsed = {
      ...parsed,
      answer: presentAskAnswer(parsed.answer, language, request.text),
    };

    if (mode === "short" || (mode === "explain" && isLongerExplanation(parsed.answer, request.previousAnswer))) {
      await writeAskCache(request, language, mode, parsed);
    }

    return { ...parsed, tier };
  });
}

export function clearQaChunks(fileHash: string): void {
  memoryChunks().delete(fileHash);
}

export function resetQaMemoryForTests(): void {
  memoryChunks().clear();
  memoryExplain().clear();
}
