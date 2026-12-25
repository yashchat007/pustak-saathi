import type { QuizQuestion } from "./contracts";

type MemoryBook = {
  title?: string;
  summary?: string;
  summaryEn?: string;
  extractedText?: string;
  extractedLanguage?: string;
  questions?: QuizQuestion[];
};

type MemoryLangBook = {
  summary?: string;
  summaryEn?: string;
  questions?: QuizQuestion[];
  audioHash?: string;
  audioParts?: number;
};

type GlobalMemory = {
  books?: Map<string, MemoryBook>;
  chunks?: Map<string, string>;
  langs?: Map<string, MemoryLangBook>;
  embeddings?: Map<string, number[][]>;
};

function langKey(fileHash: string, language: string): string {
  return `${fileHash}:${language}`;
}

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

export function saveMemoryTitle(fileHash: string, title: string): void {
  const trimmed = title.trim();
  if (!trimmed) {
    return;
  }
  const current = entry(fileHash);
  if (!current.title) {
    current.title = trimmed;
  }
}

export function getMemoryTitle(fileHash: string): string | null {
  return books().get(fileHash)?.title ?? null;
}

export function saveMemorySummary(fileHash: string, summary: string): void {
  const current = entry(fileHash);
  if (!current.summary) {
    current.summary = summary;
  }
}

export function replaceMemorySummary(fileHash: string, summary: string): void {
  entry(fileHash).summary = summary;
}

export function getMemorySummary(fileHash: string): string | null {
  return books().get(fileHash)?.summary ?? null;
}

function copyQuestions(questions: QuizQuestion[]): QuizQuestion[] {
  return questions.map((question) => ({
    question: question.question,
    expected_answer: question.expected_answer,
  }));
}

export function saveMemoryQuiz(fileHash: string, questions: QuizQuestion[]): void {
  if (questions.length !== 5) {
    return;
  }
  const current = entry(fileHash);
  if (!current.questions || current.questions.length !== 5) {
    current.questions = copyQuestions(questions);
  }
}

export function replaceMemoryQuiz(fileHash: string, questions: QuizQuestion[]): void {
  if (questions.length !== 5) {
    return;
  }
  entry(fileHash).questions = copyQuestions(questions);
}

export function getMemoryQuiz(fileHash: string): QuizQuestion[] | null {
  const questions = books().get(fileHash)?.questions;
  return questions ? copyQuestions(questions) : null;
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

function langs(): Map<string, MemoryLangBook> {
  globalMemory.__pustakMemory ??= {};
  globalMemory.__pustakMemory.langs ??= new Map();
  return globalMemory.__pustakMemory.langs;
}

function langEntry(fileHash: string, language: string): MemoryLangBook {
  const store = langs();
  const key = langKey(fileHash, language);
  const current = store.get(key) ?? {};
  store.set(key, current);
  return current;
}

export function saveMemoryLangSummary(fileHash: string, language: string, summary: string): void {
  const current = langEntry(fileHash, language);
  if (!current.summary) {
    current.summary = summary;
  }
}

export function replaceMemoryLangSummary(fileHash: string, language: string, summary: string): void {
  langEntry(fileHash, language).summary = summary;
}

export function getMemoryLangSummary(fileHash: string, language: string): string | null {
  return langs().get(langKey(fileHash, language))?.summary ?? null;
}

export function saveMemoryLangEnglishSummary(
  fileHash: string,
  language: string,
  summaryEn: string,
): void {
  const current = langEntry(fileHash, language);
  if (!current.summaryEn) {
    current.summaryEn = summaryEn;
  }
}

export function getMemoryLangEnglishSummary(fileHash: string, language: string): string | null {
  return langs().get(langKey(fileHash, language))?.summaryEn ?? null;
}

export function saveMemoryLangQuiz(
  fileHash: string,
  language: string,
  questions: QuizQuestion[],
): void {
  if (questions.length !== 5) {
    return;
  }
  const current = langEntry(fileHash, language);
  if (!current.questions || current.questions.length !== 5) {
    current.questions = copyQuestions(questions);
  }
}

export function replaceMemoryLangQuiz(
  fileHash: string,
  language: string,
  questions: QuizQuestion[],
): void {
  if (questions.length !== 5) {
    return;
  }
  langEntry(fileHash, language).questions = copyQuestions(questions);
}

export function getMemoryLangQuiz(fileHash: string, language: string): QuizQuestion[] | null {
  const questions = langs().get(langKey(fileHash, language))?.questions;
  return questions ? copyQuestions(questions) : null;
}

export function saveMemoryLangAudio(
  fileHash: string,
  language: string,
  audioHash: string,
  audioParts: number,
): void {
  const current = langEntry(fileHash, language);
  if (!current.audioParts) {
    current.audioHash = audioHash;
    current.audioParts = audioParts;
  }
}

export function clearMemoryLangAudio(fileHash: string, language: string): void {
  const current = langs().get(langKey(fileHash, language));
  if (!current) {
    return;
  }
  delete current.audioHash;
  delete current.audioParts;
}

export function getMemoryLangAudio(
  fileHash: string,
  language: string,
): { audioHash: string; audioParts: number } | null {
  const current = langs().get(langKey(fileHash, language));
  if (!current?.audioHash || !current.audioParts) {
    return null;
  }
  return { audioHash: current.audioHash, audioParts: current.audioParts };
}

export function clearMemoryLangBooks(fileHash: string): void {
  const store = langs();
  for (const key of [...store.keys()]) {
    if (key.startsWith(`${fileHash}:`)) {
      store.delete(key);
    }
  }
}

function embeddings(): Map<string, number[][]> {
  globalMemory.__pustakMemory ??= {};
  globalMemory.__pustakMemory.embeddings ??= new Map();
  return globalMemory.__pustakMemory.embeddings;
}

export function saveMemoryEmbeddings(fileHash: string, vectors: number[][]): void {
  if (!embeddings().has(fileHash)) {
    embeddings().set(fileHash, vectors);
  }
}

export function getMemoryEmbeddings(fileHash: string): number[][] | null {
  return embeddings().get(fileHash) ?? null;
}

export function clearMemoryEmbeddings(fileHash: string): void {
  embeddings().delete(fileHash);
}

export function resetMemoryCacheForTests(): void {
  globalMemory.__pustakMemory = {
    books: new Map(),
    chunks: new Map(),
    langs: new Map(),
    embeddings: new Map(),
  };
}
