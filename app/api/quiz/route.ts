import type { QuizResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { makeQuizQuestions } from "@/lib/quiz";
import { consumePaidRouteQuota } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { validateQuizRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const quota = await consumePaidRouteQuota(request, "quiz");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  const parsed = validateQuizRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  try {
    const result = await makeQuizQuestions(parsed.value);
    const body: QuizResponse = result;
    return Response.json(body);
  } catch (error) {
    if (error instanceof Error && error.message.includes("could not be read")) {
      return jsonError(error.message, 502);
    }
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
