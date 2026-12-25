import type { QuizResponse } from "@/lib/contracts";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { makeQuizQuestions, readCachedQuiz } from "@/lib/quiz";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { statusForSarvamError } from "@/lib/sarvam";
import { validateQuizRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const parsedBody = await readJsonBodyOrResponse(request);
  if (!parsedBody.ok) {
    return parsedBody.response;
  }

  const parsed = validateQuizRequest(parsedBody.value);
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const cached = await readCachedQuiz(parsed.value);
  if (cached) {
    const body: QuizResponse = cached;
    return Response.json(body);
  }

  const quota = await consumePaidRouteQuota(request, "quiz");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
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
