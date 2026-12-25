import type { GradeResponse } from "@/lib/contracts";
import { gradeAnswer, readCachedGrade } from "@/lib/grade";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { validateGradeRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const body = await readJsonBodyOrResponse(request);
  if (!body.ok) {
    return body.response;
  }

  const parsed = validateGradeRequest(body.value);
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const cached = readCachedGrade(parsed.value);
  if (cached) {
    const response: GradeResponse = cached;
    return Response.json(response);
  }

  const quota = await consumePaidRouteQuota(request, "grade");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const result = await gradeAnswer(parsed.value);
    const response: GradeResponse = result;
    return Response.json(response);
  } catch (error) {
    if (error instanceof Error && error.message.includes("could not be read")) {
      return jsonError(error.message, 502);
    }
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
