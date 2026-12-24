export type ComingSoonResponse = {
  error: string;
  stub: true;
};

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
};

export type SummarizeResponse = {
  summary: string;
  cached: boolean;
};

export type TtsRequest = {
  text: string;
  fileHash: string;
  title?: string;
};

export type TtsResponse = {
  hash: string;
  parts: number;
  cached: boolean;
};

export type DocStartResponse = {
  job_id: string;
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
};

export type QuizResponse = {
  questions: QuizQuestion[];
  cached: boolean;
};

export type TranscribeResponse = {
  transcript: string;
};

export type GradeVerdict = "correct" | "partly" | "wrong";

export type GradeRequest = {
  question: string;
  expected: string;
  answer: string;
};

export type GradeResponse = {
  verdict: GradeVerdict;
};

export type BookCacheResponse = {
  summary: string | null;
  audioParts: number;
  questions: QuizQuestion[] | null;
};

export type TranslateRequest = {
  text: string;
};

export type TranslateResponse = {
  translated_text: string;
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

export const FILE_HASH_PATTERN = /^[a-f0-9]{12}$/;
