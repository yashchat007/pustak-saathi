import { query } from "./db";
import type { AskRequest, AskResponse } from "./contracts";
import {
  embedQuestion,
  loadOrCreateChunkEmbeddings,
  rankChunksByEmbedding,
} from "./embeddings";
import { outputLanguage, parseOutputLanguage } from "./languages";
import { createHindiChatCompletion } from "./sarvam";
import { safeJsonParse } from "./text-utils";

export const QA_TIER1_CHARS = 60_000;
export const QA_CHUNK_CHARS = 800;
export const QA_CHUNK_OVERLAP = 160;
export const QA_TOP_CHUNKS = 4;
export const QA_EXPLAIN_WINDOW = 4_000;

type MemoryChunks = Map<string, string[]>;

const globalChunks = globalThis as typeof globalThis & { __pustakChunks?: MemoryChunks };

function memoryChunks(): MemoryChunks {
  globalChunks.__pustakChunks ??= new Map();
  return globalChunks.__pustakChunks;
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

export function contextAroundQuote(text: string, quote: string, window = QA_EXPLAIN_WINDOW): string {
  const needle = quote.trim();
  if (!needle) {
    return text.slice(0, window);
  }
  const index = text.indexOf(needle);
  if (index < 0) {
    return text.slice(0, Math.min(text.length, window));
  }
  const start = Math.max(0, index - Math.floor(window / 3));
  return text.slice(start, Math.min(text.length, start + window));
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
    "Do not invent facts.",
  ].join(" ");
}

function explainSystem(languageRaw?: string): string {
  const lang = outputLanguage(languageRaw);
  return [
    "Explain the previous answer using only the book text.",
    'Return JSON only: {"answer":"...","quote":"...","found":true}.',
    `Write a longer explanation of 5 to 8 sentences in ${lang.englishName} (${lang.nativeName}), using the native script.`,
    "Add the surrounding events, who did what, and why it matters.",
    "Do not repeat the previous short answer unchanged.",
    "quote must be an exact source quote from the book.",
    `If the book does not contain the answer, set found to false, leave quote empty, and say clearly in ${lang.englishName} that the book does not contain the answer.`,
    "Do not invent facts.",
  ].join(" ");
}

export async function askBook(request: AskRequest): Promise<AskResponse> {
  const language = parseOutputLanguage(request.language);
  const mode = request.mode === "explain" ? "explain" : "short";
  const tier = chooseQaTier(request.text);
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

  const followUp =
    mode === "explain" && request.previousQuestion && request.previousAnswer
      ? `\nPrevious question: ${request.previousQuestion}\nPrevious short answer: ${request.previousAnswer}\nWrite a longer explanation of that answer.`
      : "";

  const raw = await createHindiChatCompletion({
    system: mode === "explain" ? explainSystem(language) : shortSystem(language),
    user: `Mode: ${mode}\nQuestion: ${request.question}${followUp}\n\nBook text:\n${context}`,
    maxTokens: mode === "explain" ? 900 : 400,
    jsonObject: true,
    errorMessage: "Could not answer from the book.",
  });

  const parsed = parseQaJson(raw);
  if (!parsed) {
    throw new Error("Sarvam returned an answer that could not be read.");
  }

  return { ...parsed, tier };
}

export function clearQaChunks(fileHash: string): void {
  memoryChunks().delete(fileHash);
}

export function resetQaMemoryForTests(): void {
  memoryChunks().clear();
}
