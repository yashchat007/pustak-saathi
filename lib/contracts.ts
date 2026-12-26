export type ApiErrorResponse = {
  error: string;
};

export type SummarizeMode = "chunk" | "combine";

export type SummarizeRequest = {
  text: string;
  mode?: SummarizeMode;
  fileHash: string;
  title?: string;
  final?: boolean;
  language?: string;
};

export type SummarizeResponse = {
  summary: string;
  cached: boolean;
};

export type TtsRequest = {
  text: string;
  fileHash: string;
  title?: string;
  purpose?: "summary" | "answer";
  language?: string;
};

export type TtsResponse = {
  hash: string;
  parts: number;
  cached: boolean;
};

export type DocStartResponse = {
  job_id?: string;
  text?: string;
  cached?: boolean;
};

export type DocStatusResponse = {
  status: string;
  text?: string;
  error?: string;
};

export type QuizQuestion = {
  question: string;
  expected_answer: string;
};

export type QuizRequest = {
  summary: string;
  fileHash: string;
  title?: string;
  language?: string;
};

export type QuizResponse = {
  questions: QuizQuestion[];
  cached: boolean;
};

export type TranscribeResponse = {
  transcript: string;
};

export type AskMode = "short" | "explain" | "character";

export type AskRequest = {
  fileHash: string;
  question: string;
  text: string;
  mode?: AskMode;
  previousQuestion?: string;
  previousAnswer?: string;
  previousQuote?: string;
  characterName?: string;
  readingProgress?: number;
  language?: string;
};

export type RecallRequest = {
  fileHash: string;
  text: string;
  recall: string;
  title?: string;
  language?: string;
};

export type RecallMissedPoint = {
  point: string;
  question: string;
  expected_answer: string;
};

export type RecallResponse = {
  score: number;
  remembered: string[];
  missed: RecallMissedPoint[];
  encouragement: string;
  cached: boolean;
};

export type AskResponse = {
  answer: string;
  quote: string;
  found: boolean;
  tier: 1 | 2;
};

export type MissedQuestion = {
  id: number;
  user_id: string;
  book: string;
  question: string;
  expected_answer: string;
  user_answer: string;
  fixed: boolean;
  language?: string | null;
};

export type MissedSaveRequest = {
  user_id: string;
  book: string;
  question: string;
  expected_answer: string;
  user_answer: string;
  language?: string;
};

export type SampleBook = {
  id: string;
  title: string;
  file: string;
  language: "hi" | "en";
};

export type GradeVerdict = "correct" | "partly" | "wrong";

export type GradeRequest = {
  question: string;
  expected: string;
  answer: string;
  language?: string;
};

export type GradeResponse = {
  verdict: GradeVerdict;
};

export type BookCacheResponse = {
  summary: string | null;
  summaryEn: string | null;
  extractedText: string | null;
  extractedLanguage: string | null;
  audioParts: number;
  audioHash?: string | null;
  questions: QuizQuestion[] | null;
  language?: string;
};

export type TranslateRequest = {
  text: string;
  fileHash?: string;
  language?: string;
  purpose?: "summary" | "page";
  sourceLanguage?: string;
  targetLanguage?: string;
};

export type TranslateResponse = {
  translated_text: string;
  cached: boolean;
};

export type ProgressRecord = {
  user_id: string;
  book: string;
  score: number;
  total: number;
  updated_at?: string;
};

export type ProgressSaveRequest = {
  user_id: string;
  book: string;
  score: number;
  total: number;
};

export type ProgressResponse = {
  records: ProgressRecord[];
  stored: boolean;
};

export const FILE_HASH_PATTERN = /^[a-f0-9]{12}$/;
