import type { SummarizeResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { statusForSarvamError } from "@/lib/sarvam";
import { summarizeBookText } from "@/lib/summarize";
import { validateSummarizeRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const parsed = validateSummarizeRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  try {
    const result = await summarizeBookText(parsed.value);
    const body: SummarizeResponse = result;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
