import type { BookCacheResponse } from "@/lib/contracts";
import { lookupBookCache, rememberClientExtractedText } from "@/lib/book-cache";
import { sha256PrefixFromBytes } from "@/lib/hash";
import { jsonError, readJsonBodyOrResponse, rejectOversizedUpload } from "@/lib/http";
import { MAX_PDF_BYTES } from "@/lib/pdf-limits";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { sampleTextForHash } from "@/lib/samples";
import { canonicalBookComparison, MAX_BOOK_CHARS, normalizePageMarkers } from "@/lib/text-utils";
import { isFileHash, validateDocLanguage } from "@/lib/validate";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function saveExtractedCache(options: {
  request: Request;
  hash: string;
  extractedText: string;
  language: string | null;
}): Promise<Response> {
  const extractedText = normalizePageMarkers(options.extractedText.replace(/\r\n/g, "\n").replace(/\r/g, "\n"));
  if (!isFileHash(options.hash) || !extractedText) {
    return jsonError("hash and extractedText are required.", 400);
  }
  if (extractedText.length > MAX_BOOK_CHARS) {
    return jsonError("This book is too long for the current limit.", 400);
  }

  const sampleText = await sampleTextForHash(options.hash);
  if (sampleText && canonicalBookComparison(sampleText) !== canonicalBookComparison(extractedText)) {
    return jsonError("Sample book text does not match the saved book.", 400);
  }

  const quota = await consumePaidRouteQuota(options.request, "cache");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  await rememberClientExtractedText(options.hash, sampleText ?? extractedText, options.language);
  return Response.json({ saved: true, hash: options.hash });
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

  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("multipart/form-data")) {
    const oversized = rejectOversizedUpload(request, MAX_PDF_BYTES);
    if (oversized) {
      return oversized;
    }
    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonError("Could not read the book upload.", 400);
    }
    const file = form.get("file");
    if (!(file instanceof File)) {
      return jsonError("A book file is required.", 400);
    }
    if (file.size > MAX_PDF_BYTES) {
      return jsonError("That file is too large for this app (max 25 MB).", 413);
    }
    const extractedText = typeof form.get("extractedText") === "string" ? String(form.get("extractedText")).trim() : "";
    const languageRaw = typeof form.get("language") === "string" ? String(form.get("language")).trim() : "";
    let language: string | null = null;
    if (languageRaw) {
      const parsedLanguage = validateDocLanguage(languageRaw);
      if (!parsedLanguage.ok) {
        return jsonError(parsedLanguage.error, 400);
      }
      language = parsedLanguage.value;
    }
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength > MAX_PDF_BYTES) {
      return jsonError("That file is too large for this app (max 25 MB).", 413);
    }
    const hash = await sha256PrefixFromBytes(bytes);
    const claimed = typeof form.get("hash") === "string" ? String(form.get("hash")).trim() : "";
    if (claimed && claimed !== hash) {
      return jsonError("The book hash does not match the uploaded file.", 400);
    }
    return saveExtractedCache({ request, hash, extractedText, language });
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
  const sampleText = isFileHash(hash) ? await sampleTextForHash(hash) : null;
  if (!sampleText) {
    return jsonError("Upload the book file to save its text.", 400);
  }
  return saveExtractedCache({ request, hash, extractedText, language });
}
