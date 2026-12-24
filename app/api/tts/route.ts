import type { TtsResponse } from "@/lib/contracts";
import { jsonError, readJsonBody } from "@/lib/http";
import { statusForSarvamError } from "@/lib/sarvam";
import { makeSummaryAudio } from "@/lib/tts";
import { validateTtsRequest } from "@/lib/validate";

export async function POST(request: Request): Promise<Response> {
  const parsed = validateTtsRequest(await readJsonBody(request));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  try {
    const result = await makeSummaryAudio(parsed.value);
    const body: TtsResponse = result;
    return Response.json(body);
  } catch (error) {
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
