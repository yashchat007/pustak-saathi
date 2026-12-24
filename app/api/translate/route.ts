import type { TranslateResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { readCachedEnglishSummary, translateSummaryToEnglish } from "@/lib/translate";
import { validateTranslateRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const parsed = validateTranslateRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const cached = await readCachedEnglishSummary(parsed.value);
  if (cached) {
    const body: TranslateResponse = cached;
    return Response.json(body);
  }

  const quota = await consumePaidRouteQuota(request, "translate");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = await translateSummaryToEnglish(parsed.value);
    const body: TranslateResponse = result;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
