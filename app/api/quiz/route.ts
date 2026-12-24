import { comingSoon, jsonError, readJsonBody } from "@/lib/http";
import { validateQuizRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const parsed = validateQuizRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }
  return comingSoon("Quiz generation");
}
