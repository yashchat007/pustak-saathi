import type { TranslateResponse } from "@/lib/contracts";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import {
  readCachedEnglishSummary,
  readCachedPageTranslation,
  translatePageText,
  translateSummaryToEnglish,
} from "@/lib/translate";
import { validateTranslateRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const parsedBody = await readJsonBodyOrResponse(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  const parsed = validateTranslateRequest(parsedBody.value);
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const isPage = parsed.value.purpose === "page";
  const cached = isPage
    ? readCachedPageTranslation(parsed.value)
    : await readCachedEnglishSummary(parsed.value);
  if (cached) {
    const body: TranslateResponse = cached;
    return Response.json(body);
  }

  const quota = await consumePaidRouteQuota(request, "translate");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = isPage
      ? await translatePageText(parsed.value)
      : await translateSummaryToEnglish(parsed.value);
    const body: TranslateResponse = result;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
