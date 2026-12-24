import { getCachedBook, saveQuiz } from "./cache";
import type { QuizQuestion, QuizRequest, QuizResponse } from "./contracts";
import { getMemoryQuiz, saveMemoryQuiz } from "./memory-cache";
import { createHindiChatCompletion } from "./sarvam";
import { safeJsonParse } from "./text-utils";

const QUIZ_SYSTEM =
  "Write exactly 5 short quiz questions in Hindi (Devanagari) about the summary. Return JSON only, with this shape: {\"questions\":[{\"question\":\"...\",\"expected_answer\":\"...\"}]}. Each expected_answer must be a short Hindi answer. Do not add extra keys or commentary.";

const DEVANAGARI = /[\u0900-\u097F]/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readQuestion(value: unknown): QuizQuestion | null {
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
  if (!DEVANAGARI.test(question) || !DEVANAGARI.test(expected)) {
    return null;
  }
  return { question, expected_answer: expected };
}

export function parseQuizJson(raw: string): QuizQuestion[] | null {
  const parsed = safeJsonParse<unknown>(raw);
  return parseQuizValue(parsed);
}

export function parseQuizValue(value: unknown): QuizQuestion[] | null {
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
    const question = readQuestion(item);
    if (!question) {
      return null;
    }
    questions.push(question);
  }
  return questions;
}

async function generateQuizQuestions(summary: string, title?: string): Promise<QuizQuestion[]> {
  const user = title ? `Title: ${title}\n\nSummary:\n${summary}` : summary;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const raw = await createHindiChatCompletion({
      system: QUIZ_SYSTEM,
      user,
      maxTokens: 1200,
      jsonObject: true,
      errorMessage: "Could not write the quiz questions.",
    });
    const questions = parseQuizJson(raw);
    if (questions) {
      return questions;
    }
  }

  throw new Error("Sarvam returned quiz questions that could not be read.");
}

export async function readCachedQuiz(request: QuizRequest): Promise<QuizResponse | null> {
  const cachedBook = await getCachedBook(request.fileHash);
  const cachedQuestions = parseQuizValue(cachedBook?.quiz_json) ?? getMemoryQuiz(request.fileHash);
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

  const questions = await generateQuizQuestions(request.summary, request.title);
  await saveQuiz(request.fileHash, { questions });
  saveMemoryQuiz(request.fileHash, questions);
  return { questions, cached: false };
}
