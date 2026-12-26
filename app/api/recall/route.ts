import type { RecallResponse } from "@/lib/contracts";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { isOutputLanguageId } from "@/lib/languages";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { gradeChapterRecall, readCachedRecall } from "@/lib/recall";
import { statusForSarvamError } from "@/lib/sarvam";
import { MAX_BOOK_CHARS } from "@/lib/text-utils";
import { isFileHash } from "@/lib/validate";

const MAX_RECALL_CHARS = 4_000;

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
  const text = typeof body.text === "string" ? body.text.trim() : "";
  const recall = typeof body.recall === "string" ? body.recall.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim().slice(0, 200) : undefined;
  const language = typeof body.language === "string" ? body.language : undefined;

  if (!isFileHash(fileHash)) {
    return jsonError("fileHash must be a 12-character hex string.", 400);
  }
  if (!text) {
    return jsonError("Book text is required.", 400);
  }
  if (text.length > MAX_BOOK_CHARS) {
    return jsonError("This book is too long for the current limit.", 400);
  }
  if (!recall) {
    return jsonError("A chapter retelling is required.", 400);
  }
  if (recall.length > MAX_RECALL_CHARS) {
    return jsonError("The retelling is too long.", 400);
  }
  if (body.language !== undefined && !isOutputLanguageId(body.language)) {
    return jsonError("language must be one of the 10 supported Indian languages.", 400);
  }

  const recallRequest = { fileHash, text, recall, title, language };
  const cached = readCachedRecall(recallRequest);
  if (cached) {
    return Response.json(cached);
  }

  const quota = await consumePaidRouteQuota(request, "recall");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result: RecallResponse = await gradeChapterRecall(recallRequest);
    return Response.json(result);
  } catch (error) {
    if (error instanceof Error && error.message.includes("could not be read")) {
      return jsonError(error.message, 502);
    }
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
