import type { AskResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { askBook } from "@/lib/qa";
import { consumePaidRouteQuota } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { isFileHash } from "@/lib/validate";
import { MAX_BOOK_CHARS } from "@/lib/text-utils";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(request: Request): Promise<Response> {
  const quota = await consumePaidRouteQuota(request, "ask");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  const body = await readJsonBody(request);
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
    return jsonError("प्रश्न लिखें। A question is required.", 400);
  }
  if (!text) {
    return jsonError("किताब का पाठ नहीं मिला। Book text is required.", 400);
  }
  if (text.length > MAX_BOOK_CHARS) {
    return jsonError("This book is too long for the current limit.", 400);
  }

  const mode = body.mode === "explain" ? "explain" : "short";
  const previousQuestion = typeof body.previousQuestion === "string" ? body.previousQuestion : undefined;
  const previousAnswer = typeof body.previousAnswer === "string" ? body.previousAnswer : undefined;

  try {
    const result = await askBook({
      fileHash,
      question,
      text,
      mode,
      previousQuestion,
      previousAnswer,
    });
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
