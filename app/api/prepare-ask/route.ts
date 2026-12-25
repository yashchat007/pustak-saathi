import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { bookAskPrepared, prepareBookForAsk } from "@/lib/qa";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { LONG_BOOK_ASK_CHARS, MAX_BOOK_CHARS } from "@/lib/text-utils";
import { isFileHash } from "@/lib/validate";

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
  if (!isFileHash(fileHash)) {
    return jsonError("fileHash must be a 12-character hex string.", 400);
  }
  if (!text) {
    return jsonError("किताब का पाठ नहीं मिला। Book text is required.", 400);
  }
  if (text.length > MAX_BOOK_CHARS) {
    return jsonError("This book is too long for the current limit.", 400);
  }

  if (await bookAskPrepared(fileHash, text)) {
    return Response.json({ ready: true, needed: text.length > LONG_BOOK_ASK_CHARS, cached: true });
  }

  const quota = await consumePaidRouteQuota(request, "prepare");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = await prepareBookForAsk(fileHash, text);
    return Response.json({ ...result, cached: false });
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
