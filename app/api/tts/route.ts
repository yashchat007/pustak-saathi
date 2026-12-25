import type { TtsResponse } from "@/lib/contracts";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { makeSummaryAudio, readCachedSummaryAudio } from "@/lib/tts";
import { validateTtsRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const parsedBody = await readJsonBodyOrResponse(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  const parsed = validateTtsRequest(parsedBody.value);
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const cached = await readCachedSummaryAudio(parsed.value);
  if (cached) {
    const body: TtsResponse = cached;
    return Response.json(body);
  }

  const quota = await consumePaidRouteQuota(request, "tts");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = await makeSummaryAudio(parsed.value);
    const body: TtsResponse = result;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
