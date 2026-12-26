import { createHash } from "node:crypto";
import type { RecallMissedPoint, RecallRequest, RecallResponse } from "./contracts";
import { shareInflight } from "./inflight";
import {
  languageHasScript,
  outputLanguage,
  parseOutputLanguage,
  summaryHasUnexpectedDevanagari,
  summaryNeedsRewrite,
  type OutputLanguageId,
} from "./languages";
import { createHindiChatCompletion } from "./sarvam";
import { cleanUserFacingText } from "./script-clean";
import { safeJsonParse } from "./text-utils";

type CachedRecall = Omit<RecallResponse, "cached">;

const globalRecall = globalThis as typeof globalThis & {
  __pustakRecall?: Map<string, CachedRecall>;
};

function memoryRecall(): Map<string, CachedRecall> {
  globalRecall.__pustakRecall ??= new Map();
  return globalRecall.__pustakRecall;
}

function recallCacheKey(request: RecallRequest, language: OutputLanguageId): string {
  const normalized = request.recall.trim().replace(/\s+/g, " ").toLowerCase();
  return createHash("sha256")
    .update(["recall", request.fileHash, language, normalized].join("\n"))
    .digest("hex");
}

function recallSystem(languageRaw?: string): string {
  const lang = outputLanguage(languageRaw);
  return [
    "Grade the reader's chapter retelling strictly against the provided book text.",
    'Return JSON only: {"score":80,"remembered":["..."],"missed":[{"point":"...","question":"...","expected_answer":"..."}],"encouragement":"..."}.',
    "score must be an integer from 0 to 100 measuring how accurately and completely the retelling covers the main events and ideas in the book text.",
    "List 2 to 5 concise accurate points in remembered, and 0 to 3 key omitted points in missed.",
    "For each missed item, also write a short comprehension question and expected_answer grounded strictly in the book text.",
    `Write every text field in ${lang.englishName} (${lang.nativeName}), using ${lang.nativeName} script only. Do not mix in Devanagari unless the language itself uses Devanagari.`,
    "Never invent facts that are not present in the book text.",
  ].join(" ");
}

function cleanTextField(text: string, language: OutputLanguageId, sourceText: string, title?: string): string {
  const trimmed = text.trim();
  if (!trimmed) {
    return "";
  }
  if (!summaryNeedsRewrite(trimmed, language, sourceText, title) && languageHasScript(trimmed, language)) {
    return trimmed;
  }
  if (summaryHasUnexpectedDevanagari(trimmed, language) || summaryNeedsRewrite(trimmed, language, sourceText, title)) {
    return cleanUserFacingText(trimmed, language, sourceText, title);
  }
  return trimmed;
}

type RawRecallJson = {
  score?: unknown;
  remembered?: unknown;
  missed?: unknown;
  encouragement?: unknown;
};

export function parseRecallJson(
  raw: string,
  languageRaw: string | undefined,
  sourceText: string,
  title?: string,
): CachedRecall | null {
  const parsed = safeJsonParse<RawRecallJson>(raw);
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const id = parseOutputLanguage(languageRaw);
  const rawScore = Number(parsed.score);
  if (!Number.isFinite(rawScore)) {
    return null;
  }
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));
  const remembered = Array.isArray(parsed.remembered)
    ? parsed.remembered
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, 6)
        .map((item) => cleanTextField(item, id, sourceText, title))
        .filter((item) => item.length > 0)
    : [];

  const missed: RecallMissedPoint[] = Array.isArray(parsed.missed)
    ? parsed.missed
        .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
        .map((item) => {
          const point = typeof item.point === "string" ? cleanTextField(item.point, id, sourceText, title) : "";
          const question =
            typeof item.question === "string" ? cleanTextField(item.question, id, sourceText, title) : "";
          const expected =
            typeof item.expected_answer === "string"
              ? cleanTextField(item.expected_answer, id, sourceText, title)
              : "";
          return {
            point,
            question: question || point,
            expected_answer: expected || point,
          };
        })
        .filter((item) => item.point.length > 0)
        .slice(0, 4)
    : [];

  const encouragement =
    typeof parsed.encouragement === "string"
      ? cleanTextField(parsed.encouragement, id, sourceText, title)
      : "";

  return { score, remembered, missed, encouragement };
}

export function readCachedRecall(request: RecallRequest): RecallResponse | null {
  const language = parseOutputLanguage(request.language);
  const cached = memoryRecall().get(recallCacheKey(request, language));
  if (!cached) {
    return null;
  }
  return { ...cached, cached: true };
}

export async function gradeChapterRecall(request: RecallRequest): Promise<RecallResponse> {
  const language = parseOutputLanguage(request.language);
  const cached = readCachedRecall(request);
  if (cached) {
    return cached;
  }

  const key = recallCacheKey(request, language);
  return shareInflight(`recall:${key}`, async () => {
    const again = readCachedRecall(request);
    if (again) {
      return again;
    }

    const excerpt = request.text.length > 18_000 ? request.text.slice(0, 18_000) : request.text;
    const raw = await createHindiChatCompletion({
      system: recallSystem(language),
      user: `Reader retelling:\n${request.recall.trim()}\n\nBook text:\n${excerpt}`,
      maxTokens: 700,
      jsonObject: true,
      errorMessage: "Could not grade the retelling.",
    });

    const parsed = parseRecallJson(raw, language, request.text, request.title);
    if (!parsed) {
      throw new Error("Sarvam returned a recall result that could not be read.");
    }
    memoryRecall().set(key, parsed);
    return { ...parsed, cached: false };
  });
}

export function resetRecallMemoryForTests(): void {
  memoryRecall().clear();
}
