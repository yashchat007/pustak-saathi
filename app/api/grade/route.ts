import { comingSoon, jsonError, readJsonBody } from "@/lib/http";
import { validateGradeRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const parsed = validateGradeRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }
  return comingSoon("Answer grading");
}
