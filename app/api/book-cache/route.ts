import type { BookCacheResponse } from "@/lib/contracts";
import { lookupBookCache, rememberExtractedText } from "@/lib/book-cache";
import { jsonError, readJsonBody } from "@/lib/http";
import { requireSameAppRequest } from "@/lib/rate-limit";
import { isFileHash } from "@/lib/validate";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function GET(request: Request): Promise<Response> {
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

  const body = await readJsonBody(request);
  if (!isRecord(body)) {
    return jsonError("Request body must be a JSON object.", 400);
  }
  const hash = typeof body.hash === "string" ? body.hash.trim() : "";
  const extractedText = typeof body.extractedText === "string" ? body.extractedText.trim() : "";
  const languageRaw = typeof body.language === "string" ? body.language.trim() : "";
  const language = languageRaw === "en-IN" || languageRaw === "hi-IN" ? languageRaw : null;
  if (!isFileHash(hash) || !extractedText) {
    return jsonError("hash and extractedText are required.", 400);
  }

  await rememberExtractedText(hash, extractedText, language);
  return Response.json({ saved: true });
}
