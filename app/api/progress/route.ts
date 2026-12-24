import type { ProgressResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { loadProgress, saveProgress } from "@/lib/progress";
import { validateProgressSaveRequest } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  const userId = new URL(request.url).searchParams.get("user_id")?.trim() ?? "";
  if (!userId) {
    return jsonError("user_id is required.", 400);
  }
  const result = await loadProgress(userId);
  const body: ProgressResponse = result;
  return Response.json(body);
}

export async function POST(request: Request): Promise<Response> {
  const parsed = validateProgressSaveRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }
  const result = await saveProgress(parsed.value);
  return Response.json(result);
}
