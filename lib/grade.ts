import type { GradeRequest, GradeResponse, GradeVerdict } from "./contracts";
import { outputLanguage, parseOutputLanguage } from "./languages";
import { shareInflight } from "./inflight";
import { createHindiChatCompletion, gradeWithPrism } from "./sarvam";
import { safeJsonParse } from "./text-utils";

function gradeSystem(languageRaw?: string): string {
  const lang = outputLanguage(languageRaw);
  return [
    "Grade the student answer.",
    'Return JSON only: {"verdict":"correct"} or {"verdict":"partly"} or {"verdict":"wrong"}.',
    `The question and answers may be in ${lang.englishName} (${lang.nativeName}) or another language.`,
    "Use correct when the main idea matches, in any language or transliteration.",
    'Use partly when the answer gets some of the key idea right but is incomplete or vague, for example "koi shaadi hogi" for "Mrs. Bennet hopes Mr. Bingley will marry one of her daughters".',
    "Use wrong when the answer misses the idea or contradicts it.",
  ].join(" ");
}

const gradeMemory = globalThis as typeof globalThis & {
  __pustakGrades?: Map<string, GradeVerdict>;
};

function grades(): Map<string, GradeVerdict> {
  gradeMemory.__pustakGrades ??= new Map();
  return gradeMemory.__pustakGrades;
}

export function resetGradeMemoryForTests(): void {
  grades().clear();
}

function gradeCacheKey(request: GradeRequest): string {
  return [
    parseOutputLanguage(request.language),
    request.question.trim(),
    request.expected.trim(),
    request.answer.trim(),
  ].join("\n");
}

export function normalizeGradeText(value: string): string {
  return value
    .trim()
    .replace(/[?？।.!,:;]+$/g, "")
    .trim()
    .toLowerCase();
}

export function answersMatchExactly(expected: string, answer: string): boolean {
  const left = normalizeGradeText(expected);
  const right = normalizeGradeText(answer);
  return left.length > 0 && left === right;
}

function contentTokens(value: string): string[] {
  return normalizeGradeText(value)
    .split(/[^\p{L}\p{N}\p{M}]+/u)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token));
}

const STOPWORDS = new Set([
  "और",
  "एक",
  "यह",
  "वह",
  "क्या",
  "है",
  "हैं",
  "कोई",
  "होगी",
  "होगा",
  "the",
  "and",
  "for",
]);

const IDEA_ALIASES: Record<string, string[]> = {
  शादी: ["शादी", "विवाह", "shaadi", "shadi", "marriage", "marry", "wife", "पत्नी"],
  विवाह: ["शादी", "विवाह", "shaadi", "shadi", "marriage", "marry"],
  shaadi: ["शादी", "विवाह", "shaadi", "marriage", "पत्नी"],
  shadi: ["शादी", "विवाह", "shaadi", "marriage", "पत्नी"],
};

function aliasHit(token: string, otherTokens: Set<string>): boolean {
  const aliases = IDEA_ALIASES[token] ?? [];
  return aliases.some((alias) => otherTokens.has(alias));
}

export function answerCapturesPartOfIdea(expected: string, answer: string): boolean {
  const expectedTokens = contentTokens(expected);
  const answerTokens = contentTokens(answer);
  if (expectedTokens.length === 0 || answerTokens.length === 0) {
    return false;
  }

  const expectedSet = new Set(expectedTokens);
  const answerSet = new Set(answerTokens);
  const matched = new Set<string>();
  let keyIdeaAlias = false;

  for (const token of expectedTokens) {
    if (answerSet.has(token)) {
      matched.add(token);
      continue;
    }
    if (aliasHit(token, answerSet)) {
      matched.add(token);
      keyIdeaAlias = true;
    }
  }

  for (const token of answerTokens) {
    if (aliasHit(token, expectedSet)) {
      keyIdeaAlias = true;
      for (const alias of IDEA_ALIASES[token] ?? []) {
        if (expectedSet.has(alias)) {
          matched.add(alias);
        }
      }
    }
  }

  if (keyIdeaAlias) {
    return true;
  }
  return matched.size >= 2;
}

export function parseGradeVerdict(value: unknown): GradeVerdict | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (normalized === "correct" || normalized === "सही") {
    return "correct";
  }
  if (normalized === "partly" || normalized === "partial" || normalized === "आंशिक") {
    return "partly";
  }
  if (normalized === "wrong" || normalized === "incorrect" || normalized === "गलत") {
    return "wrong";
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
    system: gradeSystem(request.language),
    user: `Question: ${request.question}\nExpected: ${normalizeGradeText(request.expected)}\nAnswer: ${normalizeGradeText(request.answer)}`,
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

function softenWrongVerdict(request: GradeRequest, verdict: GradeVerdict): GradeVerdict {
  if (verdict === "wrong" && answerCapturesPartOfIdea(request.expected, request.answer)) {
    return "partly";
  }
  return verdict;
}

export function readCachedGrade(request: GradeRequest): GradeResponse | null {
  const normalized = {
    ...request,
    expected: normalizeGradeText(request.expected) || request.expected.trim(),
    answer: normalizeGradeText(request.answer) || request.answer.trim(),
  };
  if (answersMatchExactly(normalized.expected, normalized.answer)) {
    return { verdict: "correct" };
  }
  const cached = grades().get(gradeCacheKey(normalized));
  return cached ? { verdict: cached } : null;
}

export async function gradeAnswer(request: GradeRequest): Promise<GradeResponse> {
  const normalized = {
    ...request,
    expected: normalizeGradeText(request.expected) || request.expected.trim(),
    answer: normalizeGradeText(request.answer) || request.answer.trim(),
  };

  if (answersMatchExactly(normalized.expected, normalized.answer)) {
    return { verdict: "correct" };
  }

  const cacheKey = gradeCacheKey(normalized);
  const cached = grades().get(cacheKey);
  if (cached) {
    return { verdict: cached };
  }

  return shareInflight(`grade:${cacheKey}`, async () => {
    const again = grades().get(cacheKey);
    if (again) {
      return { verdict: again };
    }
    return gradeUncached(normalized, cacheKey);
  });
}

async function gradeUncached(normalized: GradeRequest, cacheKey: string): Promise<GradeResponse> {

  try {
    const prismChoice = await gradeWithPrism({
      question: normalized.question,
      expected: normalized.expected,
      answer: normalized.answer,
    });
    const verdict = parseGradeVerdict(prismChoice);
    if (verdict && verdict !== "wrong") {
      grades().set(cacheKey, verdict);
      return { verdict };
    }
    if (verdict === "wrong") {
      try {
        const fallback = await gradeWithSarvam105b(normalized);
        const softened = softenWrongVerdict(normalized, fallback === "wrong" ? "wrong" : fallback);
        grades().set(cacheKey, softened);
        return { verdict: softened };
      } catch {
        const softened = softenWrongVerdict(normalized, "wrong");
        grades().set(cacheKey, softened);
        return { verdict: softened };
      }
    }
  } catch {
    // Fall back to sarvam-105b when Prism is unavailable or returns a bad grade.
  }

  const fallback = softenWrongVerdict(normalized, await gradeWithSarvam105b(normalized));
  grades().set(cacheKey, fallback);
  return { verdict: fallback };
}
