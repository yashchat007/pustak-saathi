import { comingSoon, jsonError, readJsonBody } from "@/lib/http";
import { validateTranslateRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const parsed = validateTranslateRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }
  return comingSoon("English translation");
}
