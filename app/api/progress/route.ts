import { comingSoon, jsonError, readJsonBody } from "@/lib/http";
import { validateProgressSaveRequest } from "@/lib/validate";

export async function GET(): Promise<Response> {
  return comingSoon("Saved progress");
}

export async function POST(request: Request): Promise<Response> {
  const parsed = validateProgressSaveRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }
  return comingSoon("Saved progress");
}
