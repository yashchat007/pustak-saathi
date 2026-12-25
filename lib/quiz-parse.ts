import type { QuizQuestion } from "./contracts";
import {
  languageHasScript,
  parseOutputLanguage,
  summaryHasUnexpectedDevanagari,
  type OutputLanguageId,
} from "./languages";
import { safeJsonParse } from "./text-utils";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readQuestion(value: unknown, language: OutputLanguageId): QuizQuestion | null {
  if (!isRecord(value)) {
    return null;
  }
  const question = typeof value.question === "string" ? value.question.trim() : "";
  const expected =
    typeof value.expected_answer === "string"
      ? value.expected_answer.trim()
      : typeof value.expected === "string"
        ? value.expected.trim()
        : "";
  if (!question || !expected) {
    return null;
  }
  if (!languageHasScript(question, language) || !languageHasScript(expected, language)) {
    return null;
  }
  if (
    summaryHasUnexpectedDevanagari(question, language) ||
    summaryHasUnexpectedDevanagari(expected, language)
  ) {
    return null;
  }
  return { question, expected_answer: expected };
}

export function parseQuizJson(raw: string, languageRaw?: string): QuizQuestion[] | null {
  const parsed = safeJsonParse<unknown>(raw);
  return parseQuizValue(parsed, languageRaw);
}

export function parseQuizValue(value: unknown, languageRaw?: string): QuizQuestion[] | null {
  const language = parseOutputLanguage(languageRaw);
  const list = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.questions)
      ? value.questions
      : null;
  if (!list || list.length !== 5) {
    return null;
  }

  const questions: QuizQuestion[] = [];
  for (const item of list) {
    const question = readQuestion(item, language);
    if (!question) {
      return null;
    }
    questions.push(question);
  }
  return questions;
}
