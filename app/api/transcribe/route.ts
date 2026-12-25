import type { TranscribeResponse } from "@/lib/contracts";
import { jsonError, rejectOversizedUpload } from "@/lib/http";
import { consumePaidRouteQuota, requireSameAppRequest } from "@/lib/rate-limit";
import { SarvamRequestError, statusForSarvamError } from "@/lib/sarvam";
import { transcribeSpokenAnswer } from "@/lib/dictate";
import { isOutputLanguageId, parseOutputLanguage } from "@/lib/languages";
import { filenameForAudio, MAX_AUDIO_BYTES, normalizeAudioMime, validateAudioUpload } from "@/lib/stt";

export async function POST(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const oversized = rejectOversizedUpload(request, MAX_AUDIO_BYTES);
  if (oversized) {
    return oversized;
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
  const validSize = validateAudioUpload({ size: file.size, mimeType, filename });
  if (!validSize.ok) {
    return jsonError(validSize.error, 400);
  }

  const engineRaw = form.get("engine");
  const engine = engineRaw === "dictate" ? "dictate" : "saaras";
  const languageRaw = form.get("language");
  if (typeof languageRaw === "string" && languageRaw && !isOutputLanguageId(languageRaw)) {
    return jsonError("language must be one of the 10 supported Indian languages.", 400);
  }
  const language = parseOutputLanguage(languageRaw);

  const bytes = Buffer.from(await file.arrayBuffer());
  const valid = validateAudioUpload({ size: bytes.byteLength, mimeType, filename });
  if (!valid.ok) {
    return jsonError(valid.error, 400);
  }

  const quota = await consumePaidRouteQuota(request, "transcribe");
  if (!quota.ok) {
    return jsonError(quota.error, quota.status);
  }

  try {
    const transcript = await transcribeSpokenAnswer({
      bytes,
      filename,
      mimeType,
      language,
      engine,
    });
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
