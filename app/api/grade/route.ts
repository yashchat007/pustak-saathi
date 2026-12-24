import type { GradeResponse } from "@/lib/contracts";
import { gradeAnswer } from "@/lib/grade";
import { jsonError, readJsonBody } from "@/lib/http";
import { consumePaidRouteQuota } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { validateGradeRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const quota = await consumePaidRouteQuota(request, "grade");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  const parsed = validateGradeRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  try {
    const result = await gradeAnswer(parsed.value);
    const body: GradeResponse = result;
    return Response.json(body);
  } catch (error) {
    if (error instanceof Error && error.message.includes("could not be read")) {
      return jsonError(error.message, 502);
    }
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
