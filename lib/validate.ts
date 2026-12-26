import {
  FILE_HASH_PATTERN,
  type GradeRequest,
  type ProgressSaveRequest,
  type QuizRequest,
  type SummarizeMode,
  type SummarizeRequest,
  type TranslateRequest,
  type TtsRequest,
} from "./contracts";
import { isDocLanguageCode, isOutputLanguageId, parseDocLanguage } from "./languages";
import { MAX_SUMMARIZE_CHARS, MAX_TTS_CHARS } from "./text-utils";

export const MAX_GRADE_FIELD_CHARS = 2_000;
export const MAX_USER_ID_CHARS = 80;
export const MAX_BOOK_NAME_CHARS = 200;
export const MAX_MISSED_QUESTION_CHARS = 500;
export const MAX_MISSED_ANSWER_CHARS = 2_000;

export type ValidationOk<T> = { ok: true; value: T };
export type ValidationErr = { ok: false; error: string };
export type ValidationResult<T> = ValidationOk<T> | ValidationErr;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function isFileHash(value: string): boolean {
  return FILE_HASH_PATTERN.test(value);
}

export function validateSummarizeRequest(body: unknown): ValidationResult<SummarizeRequest> {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const text = readString(body.text)?.trim() ?? "";
  if (!text) {
    return { ok: false, error: "Book text is required." };
  }
  if (text.length > MAX_SUMMARIZE_CHARS) {
    return {
      ok: false,
      error: `This request is too long. Send at most ${MAX_SUMMARIZE_CHARS} characters per summary call.`,
    };
  }

  let mode: SummarizeMode = "chunk";
  if (body.mode !== undefined) {
    if (body.mode !== "chunk" && body.mode !== "combine") {
      return { ok: false, error: "mode must be chunk or combine." };
    }
    mode = body.mode;
  }

  const fileHash = readString(body.fileHash);
  if (!fileHash || !isFileHash(fileHash)) {
    return { ok: false, error: "fileHash must be a 12-character hex string." };
  }

  let title: string | undefined;
  if (body.title !== undefined) {
    const rawTitle = readString(body.title)?.trim();
    if (!rawTitle) {
      return { ok: false, error: "title must be a non-empty string when provided." };
    }
    title = rawTitle.slice(0, 200);
  }

  let final = false;
  if (body.final !== undefined) {
    if (typeof body.final !== "boolean") {
      return { ok: false, error: "final must be a boolean when provided." };
    }
    final = body.final;
  }

  let language: string | undefined;
  if (body.language !== undefined) {
    if (!isOutputLanguageId(body.language)) {
      return { ok: false, error: "language must be one of the 10 supported Indian languages." };
    }
    language = body.language;
  }

  return { ok: true, value: { text, mode, fileHash, title, final, language } };
}

export function validateTtsRequest(body: unknown): ValidationResult<TtsRequest> {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const text = readString(body.text)?.trim() ?? "";
  if (!text) {
    return { ok: false, error: "Summary text is required." };
  }
  if (text.length > MAX_TTS_CHARS) {
    return {
      ok: false,
      error: `Summary is too long for audio. Keep it under ${MAX_TTS_CHARS} characters.`,
    };
  }

  const fileHash = readString(body.fileHash);
  if (!fileHash || !isFileHash(fileHash)) {
    return { ok: false, error: "fileHash must be a 12-character hex string." };
  }

  let title: string | undefined;
  if (body.title !== undefined) {
    const rawTitle = readString(body.title)?.trim();
    if (!rawTitle) {
      return { ok: false, error: "title must be a non-empty string when provided." };
    }
    title = rawTitle.slice(0, 200);
  }

  let purpose: "summary" | "answer" = "summary";
  if (body.purpose !== undefined) {
    if (body.purpose !== "summary" && body.purpose !== "answer") {
      return { ok: false, error: "purpose must be summary or answer." };
    }
    purpose = body.purpose;
  }

  let language: string | undefined;
  if (body.language !== undefined) {
    if (!isOutputLanguageId(body.language)) {
      return { ok: false, error: "language must be one of the 10 supported Indian languages." };
    }
    language = body.language;
  }

  return { ok: true, value: { text, fileHash, title, purpose, language } };
}

export function validateAudioQuery(hash: string | null, part: string | null): ValidationResult<{
  hash: string;
  part: number;
}> {
  if (!hash || !isFileHash(hash)) {
    return { ok: false, error: "hash must be a 12-character hex string." };
  }
  if (part === null || part === "") {
    return { ok: false, error: "part is required." };
  }
  if (!/^\d+$/.test(part)) {
    return { ok: false, error: "part must be a non-negative integer." };
  }
  const partNumber = Number(part);
  if (!Number.isInteger(partNumber) || partNumber < 0 || partNumber > 50) {
    return { ok: false, error: "part is out of range." };
  }
  return { ok: true, value: { hash, part: partNumber } };
}

export function validateQuizRequest(body: unknown): ValidationResult<QuizRequest> {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const summary = readString(body.summary)?.trim() ?? "";
  if (!summary) {
    return { ok: false, error: "summary is required." };
  }
  if (summary.length > 4_000) {
    return { ok: false, error: "The summary is too long to quiz." };
  }
  const fileHash = readString(body.fileHash);
  if (!fileHash || !isFileHash(fileHash)) {
    return { ok: false, error: "fileHash must be a 12-character hex string." };
  }

  let title: string | undefined;
  if (body.title !== undefined) {
    const rawTitle = readString(body.title)?.trim();
    if (!rawTitle) {
      return { ok: false, error: "title must be a non-empty string when provided." };
    }
    title = rawTitle.slice(0, 200);
  }

  let language: string | undefined;
  if (body.language !== undefined) {
    if (!isOutputLanguageId(body.language)) {
      return { ok: false, error: "language must be one of the 10 supported Indian languages." };
    }
    language = body.language;
  }

  return { ok: true, value: { summary, fileHash, title, language } };
}

export function validateGradeRequest(body: unknown): ValidationResult<GradeRequest> {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const question = readString(body.question)?.trim() ?? "";
  const expected = readString(body.expected)?.trim() ?? "";
  const answer = readString(body.answer)?.trim() ?? "";
  if (!question || !expected || !answer) {
    return { ok: false, error: "question, expected, and answer are required." };
  }
  if (
    question.length > MAX_GRADE_FIELD_CHARS ||
    expected.length > MAX_GRADE_FIELD_CHARS ||
    answer.length > MAX_GRADE_FIELD_CHARS
  ) {
    return { ok: false, error: "The question or answer is too long." };
  }
  let language: string | undefined;
  if (body.language !== undefined) {
    if (!isOutputLanguageId(body.language)) {
      return { ok: false, error: "language must be one of the 10 supported Indian languages." };
    }
    language = body.language;
  }
  return {
    ok: true,
    value: { question, expected, answer, language },
  };
}

export function validateTranslateRequest(body: unknown): ValidationResult<TranslateRequest> {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const text = readString(body.text)?.trim() ?? "";
  if (!text) {
    return { ok: false, error: "text is required." };
  }
  if (text.length > 4_000) {
    return { ok: false, error: "The summary is too long to translate." };
  }

  let fileHash: string | undefined;
  if (body.fileHash !== undefined) {
    const rawHash = readString(body.fileHash);
    if (!rawHash || !isFileHash(rawHash)) {
      return { ok: false, error: "fileHash must be a 12-character hex string." };
    }
    fileHash = rawHash;
  }

  let language: string | undefined;
  if (body.language !== undefined) {
    if (!isOutputLanguageId(body.language)) {
      return { ok: false, error: "language must be one of the 10 supported Indian languages." };
    }
    language = body.language;
  }

  let purpose: "summary" | "page" = "summary";
  if (body.purpose !== undefined) {
    if (body.purpose !== "summary" && body.purpose !== "page") {
      return { ok: false, error: "purpose must be summary or page." };
    }
    purpose = body.purpose;
  }

  if (purpose === "page" && text.length > 2_200) {
    return { ok: false, error: "Only one visible reading page (up to 2,200 characters) can be translated at a time." };
  }

  let sourceLanguage: string | undefined;
  if (body.sourceLanguage !== undefined) {
    const rawSource = readString(body.sourceLanguage)?.trim();
    if (rawSource === "auto" || rawSource === "en" || rawSource === "en-IN") {
      sourceLanguage = rawSource === "en" ? "en-IN" : rawSource;
    } else if (rawSource && isOutputLanguageId(rawSource)) {
      sourceLanguage = rawSource;
    } else if (rawSource && isDocLanguageCode(rawSource)) {
      sourceLanguage = rawSource;
    } else {
      return { ok: false, error: "sourceLanguage is not supported." };
    }
  }

  let targetLanguage: string | undefined;
  if (body.targetLanguage !== undefined) {
    if (!isOutputLanguageId(body.targetLanguage)) {
      return { ok: false, error: "targetLanguage must be one of the 10 supported Indian languages." };
    }
    targetLanguage = body.targetLanguage;
  }

  return { ok: true, value: { text, fileHash, language, purpose, sourceLanguage, targetLanguage } };
}

export function isDocJobId(value: string): boolean {
  return /^[A-Za-z0-9_-]{8,80}$/.test(value);
}

export function validateProgressSaveRequest(body: unknown): ValidationResult<ProgressSaveRequest> {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }
  const userId = readString(body.user_id)?.trim() ?? "";
  const book = readString(body.book)?.trim() ?? "";
  if (!userId || !book) {
    return { ok: false, error: "user_id and book are required." };
  }
  if (userId.length > MAX_USER_ID_CHARS) {
    return { ok: false, error: "user_id is too long." };
  }
  if (book.length > MAX_BOOK_NAME_CHARS) {
    return { ok: false, error: "book is too long." };
  }
  if (typeof body.score !== "number" || typeof body.total !== "number") {
    return { ok: false, error: "score and total must be numbers." };
  }
  if (!Number.isFinite(body.score) || !Number.isInteger(body.total) || body.score < 0 || body.total < 0) {
    return { ok: false, error: "score and total must be non-negative numbers." };
  }
  if (Math.round(body.score * 2) !== body.score * 2) {
    return { ok: false, error: "score must be in steps of 0.5." };
  }
  return {
    ok: true,
    value: { user_id: userId, book, score: body.score, total: body.total },
  };
}

export function validateDocLanguage(value: unknown): ValidationResult<string> {
  if (value === "en-IN") {
    return { ok: true, value: "en-IN" };
  }
  if (isOutputLanguageId(value)) {
    return { ok: true, value: parseDocLanguage(value) };
  }
  if (typeof value === "string" && isDocLanguageCode(value)) {
    return { ok: true, value };
  }
  return { ok: false, error: "language must be English or one of the 10 supported Indian languages." };
}
