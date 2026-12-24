import type { TranscribeResponse } from "@/lib/contracts";
import { jsonError } from "@/lib/http";
import { consumePaidRouteQuota } from "@/lib/rate-limit";
import { SarvamRequestError, statusForSarvamError } from "@/lib/sarvam";
import { filenameForAudio, normalizeAudioMime, transcribeAnswer, validateAudioUpload } from "@/lib/stt";

export async function POST(request: Request): Promise<Response> {
  const quota = await consumePaidRouteQuota(request, "transcribe");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError("रिकॉर्डिंग नहीं पढ़ी जा सकी। Could not read the audio upload.", 400);
  }

  const file = form.get("file");
  if (!(file instanceof File)) {
    return jsonError("ऑडियो फ़ाइल चाहिए। An audio file is required.", 400);
  }

  const mimeType = normalizeAudioMime(file.type || "application/octet-stream");
  const filename = filenameForAudio(mimeType, file.name);
  const bytes = Buffer.from(await file.arrayBuffer());
  const valid = validateAudioUpload({ size: bytes.byteLength, mimeType, filename });
  if (!valid.ok) {
    return jsonError(valid.error, 400);
  }

  try {
    const transcript = await transcribeAnswer({ bytes, filename, mimeType });
    const body: TranscribeResponse = { transcript };
    return Response.json(body);
  } catch (error) {
    if (error instanceof SarvamRequestError && error.status === 400) {
      return jsonError(error.message, 400);
    }
    const mapped = statusForSarvamError(error);
    return jsonError(mapped.message, mapped.status);
  }
}
