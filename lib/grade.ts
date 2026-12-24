import type { GradeRequest, GradeResponse, GradeVerdict } from "./contracts";
import { createHindiChatCompletion, gradeWithPrism } from "./sarvam";
import { safeJsonParse } from "./text-utils";

const GRADE_SYSTEM =
  'Grade the student answer. Return JSON only: {"verdict":"correct"} or {"verdict":"partly"} or {"verdict":"wrong"}. Use correct when the main idea matches, in any language or Hinglish transliteration. Use partly when the answer gets some of the key idea right but is incomplete or vague, for example "koi shaadi hogi" for "Mrs. Bennet hopes Mr. Bingley will marry one of her daughters". Use wrong when the answer misses the idea or contradicts it.';

export function answersMatchExactly(expected: string, answer: string): boolean {
  return expected.trim() === answer.trim() && expected.trim().length > 0;
}

export function parseGradeVerdict(value: unknown): GradeVerdict | null {
  if (value === "correct" || value === "partly" || value === "wrong") {
    return value;
  }
  return null;
}

export function parseGradeJson(raw: string): GradeVerdict | null {
  const parsed = safeJsonParse<unknown>(raw);
  if (typeof parsed === "string") {
    return parseGradeVerdict(parsed.trim());
  }
  if (typeof parsed === "object" && parsed !== null && "verdict" in parsed) {
    const verdict = (parsed as { verdict?: unknown }).verdict;
    return typeof verdict === "string" ? parseGradeVerdict(verdict.trim()) : null;
  }
  return parseGradeVerdict(raw.trim());
}

async function gradeWithSarvam105b(request: GradeRequest): Promise<GradeVerdict> {
  const raw = await createHindiChatCompletion({
    system: GRADE_SYSTEM,
    user: `Question: ${request.question}\nExpected: ${request.expected}\nAnswer: ${request.answer}`,
    maxTokens: 80,
    jsonObject: true,
    errorMessage: "Could not grade the answer.",
  });
  const verdict = parseGradeJson(raw);
  if (!verdict) {
    throw new Error("Sarvam returned a grade that could not be read.");
  }
  return verdict;
}

export async function gradeAnswer(request: GradeRequest): Promise<GradeResponse> {
  if (answersMatchExactly(request.expected, request.answer)) {
    return { verdict: "correct" };
  }

  try {
    const prismChoice = await gradeWithPrism({
      question: request.question,
      expected: request.expected,
      answer: request.answer,
    });
    const verdict = parseGradeVerdict(prismChoice);
    if (verdict) {
      return { verdict };
    }
  } catch {
    // Fall back to sarvam-105b when Prism is unavailable or returns a bad grade.
  }

  return { verdict: await gradeWithSarvam105b(request) };
}
