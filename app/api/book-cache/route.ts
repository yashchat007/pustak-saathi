import type { BookCacheResponse } from "@/lib/contracts";
import { lookupBookCache, rememberClientExtractedText } from "@/lib/book-cache";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { sampleTextForHash } from "@/lib/samples";
import { MAX_BOOK_CHARS } from "@/lib/text-utils";
import { isFileHash, validateDocLanguage } from "@/lib/validate";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function GET(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const params = new URL(request.url).searchParams;
  const hash = params.get("hash");
  if (!hash || !isFileHash(hash)) {
    return jsonError("hash must be a 12-character hex string.", 400);
  }

  const body: BookCacheResponse = await lookupBookCache(hash, params.get("lang"));
  return Response.json(body);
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
  const hash = typeof body.hash === "string" ? body.hash.trim() : "";
  const extractedText = typeof body.extractedText === "string" ? body.extractedText.trim() : "";
  const languageRaw = typeof body.language === "string" ? body.language.trim() : "";
  let language: string | null = null;
  if (languageRaw) {
    const parsedLanguage = validateDocLanguage(languageRaw);
    if (!parsedLanguage.ok) {
      return jsonError(parsedLanguage.error, 400);
    }
    language = parsedLanguage.value;
  }
  if (!isFileHash(hash) || !extractedText) {
    return jsonError("hash and extractedText are required.", 400);
  }
  if (extractedText.length > MAX_BOOK_CHARS) {
    return jsonError("This book is too long for the current limit.", 400);
  }

  const sampleText = await sampleTextForHash(hash);
  if (sampleText && sampleText !== extractedText) {
    return jsonError("Sample book text does not match the saved book.", 400);
  }

  const quota = await consumePaidRouteQuota(request, "cache");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  await rememberClientExtractedText(hash, sampleText ?? extractedText, language);
  return Response.json({ saved: true });
}
