import type { ProgressResponse } from "@/lib/contracts";
import { jsonError, readJsonBodyOrResponse } from "@/lib/http";
import { MAX_USER_ID_CHARS } from "@/lib/validate";
import { loadProgress, saveProgress } from "@/lib/progress";
import { requireSameAppRequest } from "@/lib/rate-limit";
import { validateProgressSaveRequest } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }
  const userId = new URL(request.url).searchParams.get("user_id")?.trim() ?? "";
  if (!userId) {
    return jsonError("user_id is required.", 400);
  }
  if (userId.length > MAX_USER_ID_CHARS) {
    return jsonError("user_id is too long.", 400);
  }
  const result = await loadProgress(userId);
  const body: ProgressResponse = result;
  return Response.json(body);
}

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }
  const body = await readJsonBodyOrResponse(request);
  if (!body.ok) {
    return body.response;
  }
  const parsed = validateProgressSaveRequest(body.value);
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }
  const result = await saveProgress(parsed.value);
  return Response.json(result);
}
