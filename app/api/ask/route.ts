import type { AskResponse } from "@/lib/contracts";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { isOutputLanguageId } from "@/lib/languages";
import { askBook, readCachedAskAnswer } from "@/lib/qa";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { isFileHash } from "@/lib/validate";
import { MAX_BOOK_CHARS } from "@/lib/text-utils";

const MAX_ASK_QUESTION_CHARS = 500;
const MAX_ASK_QUOTE_CHARS = 2_000;
const MAX_CHARACTER_NAME_CHARS = 80;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const parsedBody = await readJsonBodyOrResponse(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }
  const body = parsedBody.value;
  if (!isRecord(body)) {
    return jsonError("Request body must be a JSON object.", 400);
  }

  const fileHash = typeof body.fileHash === "string" ? body.fileHash : "";
  const question = typeof body.question === "string" ? body.question.trim() : "";
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!isFileHash(fileHash)) {
    return jsonError("fileHash must be a 12-character hex string.", 400);
  }
  if (!question) {
    return jsonError("A question is required.", 400);
  }
  if (question.length > MAX_ASK_QUESTION_CHARS) {
    return jsonError("The question is too long.", 400);
  }
  if (!text) {
    return jsonError("Book text is required.", 400);
  }
  if (text.length > MAX_BOOK_CHARS) {
    return jsonError("This book is too long for the current limit.", 400);
  }
  if (body.language !== undefined && !isOutputLanguageId(body.language)) {
    return jsonError("language must be one of the 10 supported Indian languages.", 400);
  }

  const mode =
    body.mode === "explain"
      ? "explain"
      : body.mode === "character"
        ? "character"
        : "short";
  const previousQuestion =
    typeof body.previousQuestion === "string" ? body.previousQuestion.slice(0, MAX_ASK_QUESTION_CHARS) : undefined;
  const previousAnswer =
    typeof body.previousAnswer === "string" ? body.previousAnswer.slice(0, MAX_ASK_QUOTE_CHARS) : undefined;
  const previousQuote =
    typeof body.previousQuote === "string" ? body.previousQuote.slice(0, MAX_ASK_QUOTE_CHARS) : undefined;
  const characterName =
    typeof body.characterName === "string" ? body.characterName.trim().slice(0, MAX_CHARACTER_NAME_CHARS) : undefined;
  const rawProgress = Number(body.readingProgress);
  const readingProgress =
    Number.isFinite(rawProgress) && rawProgress > 0
      ? Math.max(10, Math.min(100, Math.round(rawProgress)))
      : undefined;
  const language = typeof body.language === "string" ? body.language : undefined;
  const askRequest = {
    fileHash,
    question,
    text,
    mode,
    previousQuestion,
    previousAnswer,
    previousQuote,
    characterName,
    readingProgress,
    language,
  } as const;

  const cached = await readCachedAskAnswer(askRequest);
  if (cached) {
    return Response.json(cached);
  }

  const quota = await consumePaidRouteQuota(request, "ask");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = await askBook(askRequest);
    const response: AskResponse = result;
    return Response.json(response);
  } catch (error) {
    if (error instanceof Error && error.message.includes("could not be read")) {
      return jsonError(error.message, 502);
    }
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
