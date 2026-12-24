import type { QuizQuestion } from "./contracts";

type MemoryBook = {
  summary?: string;
  summaryEn?: string;
  extractedText?: string;
  extractedLanguage?: string;
  questions?: QuizQuestion[];
};

type GlobalMemory = {
  books?: Map<string, MemoryBook>;
  chunks?: Map<string, string>;
};

const globalMemory = globalThis as typeof globalThis & { __pustakMemory?: GlobalMemory };

function books(): Map<string, MemoryBook> {
  globalMemory.__pustakMemory ??= {};
  globalMemory.__pustakMemory.books ??= new Map();
  return globalMemory.__pustakMemory.books;
}

function entry(fileHash: string): MemoryBook {
  const store = books();
  const current = store.get(fileHash) ?? {};
  store.set(fileHash, current);
  return current;
}

export function saveMemorySummary(fileHash: string, summary: string): void {
  const current = entry(fileHash);
  if (!current.summary) {
    current.summary = summary;
  }
}

export function getMemorySummary(fileHash: string): string | null {
  return books().get(fileHash)?.summary ?? null;
}

export function saveMemoryQuiz(fileHash: string, questions: QuizQuestion[]): void {
  const current = entry(fileHash);
  if (!current.questions) {
    current.questions = questions;
  }
}

export function getMemoryQuiz(fileHash: string): QuizQuestion[] | null {
  return books().get(fileHash)?.questions ?? null;
}

export function saveMemoryEnglishSummary(fileHash: string, summaryEn: string): void {
  const current = entry(fileHash);
  if (!current.summaryEn) {
    current.summaryEn = summaryEn;
  }
}

export function getMemoryEnglishSummary(fileHash: string): string | null {
  return books().get(fileHash)?.summaryEn ?? null;
}

export function clearMemoryDerivedBookCache(fileHash: string): void {
  const current = books().get(fileHash);
  if (!current) {
    return;
  }
  delete current.summary;
  delete current.summaryEn;
  delete current.questions;
}

export function saveMemoryExtractedText(
  fileHash: string,
  extractedText: string,
  language?: string | null,
): void {
  const current = entry(fileHash);
  if (language) {
    current.extractedText = extractedText;
    current.extractedLanguage = language;
    return;
  }
  if (!current.extractedText) {
    current.extractedText = extractedText;
  }
}

export function getMemoryExtractedText(fileHash: string): string | null {
  return books().get(fileHash)?.extractedText ?? null;
}

export function getMemoryExtractedLanguage(fileHash: string): string | null {
  return books().get(fileHash)?.extractedLanguage ?? null;
}

function chunks(): Map<string, string> {
  globalMemory.__pustakMemory ??= {};
  globalMemory.__pustakMemory.chunks ??= new Map();
  return globalMemory.__pustakMemory.chunks;
}

export function saveMemoryChunkSummary(chunkHash: string, summary: string): void {
  if (!chunks().has(chunkHash)) {
    chunks().set(chunkHash, summary);
  }
}

export function getMemoryChunkSummary(chunkHash: string): string | null {
  return chunks().get(chunkHash) ?? null;
}

export function resetMemoryCacheForTests(): void {
  globalMemory.__pustakMemory = { books: new Map(), chunks: new Map() };
}
