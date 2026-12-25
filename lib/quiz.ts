import { getCachedBook, getCachedLangBook, saveLangQuiz, saveQuiz } from "./cache";
import { getMemoryLangSummary, getMemorySummary } from "./memory-cache";
import type { QuizQuestion, QuizRequest, QuizResponse } from "./contracts";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  languageHasScript,
  outputLanguage,
  parseOutputLanguage,
  summaryHasUnexpectedDevanagari,
  type OutputLanguageId,
} from "./languages";
import {
  getMemoryLangQuiz,
  getMemoryQuiz,
  saveMemoryLangQuiz,
  saveMemoryQuiz,
} from "./memory-cache";
import { shareInflight } from "./inflight";
import { createHindiChatCompletion } from "./sarvam";
import { safeJsonParse } from "./text-utils";

function quizSystem(language: OutputLanguageId): string {
  const lang = outputLanguage(language);
  return [
    `Write exactly 5 short quiz questions in ${lang.englishName} (${lang.nativeName}) about the summary.`,
    'Return JSON only, with this shape: {"questions":[{"question":"...","expected_answer":"..."}]}.',
    `Each expected_answer must be a short ${lang.englishName} answer.`,
    "Ask about the main plot, who did what, and the ending.",
    `Write every question and answer in ${lang.nativeName} script only.`,
    "Transliterate names, money units, and culture terms into that script. Do not mix in Devanagari unless the language itself uses Devanagari.",
    "Do not add extra keys or commentary.",
  ].join(" ");
}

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

async function generateQuizQuestions(
  summary: string,
  title: string | undefined,
  language: OutputLanguageId,
): Promise<QuizQuestion[]> {
  const user = title ? `Title: ${title}\n\nSummary:\n${summary}` : summary;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await createHindiChatCompletion({
      system: quizSystem(language),
      user,
      maxTokens: 1200,
      jsonObject: true,
      errorMessage: "Could not write the quiz questions.",
    });
    const questions = parseQuizJson(raw, language);
    if (questions) {
      return questions;
    }
  }

  throw new Error("Sarvam returned quiz questions that could not be read.");
}

export async function readCachedQuiz(request: QuizRequest): Promise<QuizResponse | null> {
  const language = parseOutputLanguage(request.language);
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    const cachedBook = await getCachedBook(request.fileHash);
    const cachedQuestions = parseQuizValue(cachedBook?.quiz_json, language) ?? getMemoryQuiz(request.fileHash);
    if (cachedQuestions) {
      return { questions: cachedQuestions, cached: true };
    }
    return null;
  }

  const cachedBook = await getCachedLangBook(request.fileHash, language);
  const cachedQuestions =
    parseQuizValue(cachedBook?.quiz_json, language) ?? getMemoryLangQuiz(request.fileHash, language);
  if (cachedQuestions) {
    return { questions: cachedQuestions, cached: true };
  }
  return null;
}

export async function makeQuizQuestions(request: QuizRequest): Promise<QuizResponse> {
  const cached = await readCachedQuiz(request);
  if (cached) {
    return cached;
  }

  const language = parseOutputLanguage(request.language);
  return shareInflight(`quiz:${request.fileHash}:${language}`, async () => {
    const again = await readCachedQuiz(request);
    if (again) {
      return again;
    }

    const questions = await generateQuizQuestions(request.summary, request.title, language);
    const storedSummary =
      language === DEFAULT_OUTPUT_LANGUAGE
        ? (await getCachedBook(request.fileHash))?.summary_hi?.trim() || getMemorySummary(request.fileHash)
        : (await getCachedLangBook(request.fileHash, language))?.summary?.trim() ||
          getMemoryLangSummary(request.fileHash, language);
    if (storedSummary && storedSummary === request.summary.trim()) {
      if (language === DEFAULT_OUTPUT_LANGUAGE) {
        await saveQuiz(request.fileHash, { questions });
        saveMemoryQuiz(request.fileHash, questions);
      } else {
        await saveLangQuiz(request.fileHash, language, { questions });
        saveMemoryLangQuiz(request.fileHash, language, questions);
      }
    }
    return { questions, cached: false };
  });
}
