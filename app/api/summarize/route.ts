import type { SummarizeResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { readCachedSummary, summarizeBookText } from "@/lib/summarize";
import { validateSummarizeRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const parsed = validateSummarizeRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const cached = await readCachedSummary(parsed.value);
  if (cached) {
    const body: SummarizeResponse = cached;
    return Response.json(body);
  }

  const quota = await consumePaidRouteQuota(request, "summarize");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = await summarizeBookText(parsed.value);
    const body: SummarizeResponse = result;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
