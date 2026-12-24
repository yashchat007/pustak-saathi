import { jsonError } from "@/lib/http";
import { readAudioPart } from "@/lib/tts";
import { validateAudioQuery } from "@/lib/validate";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const parsed = validateAudioQuery(url.searchParams.get("hash"), url.searchParams.get("part"));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const mp3 = await readAudioPart(parsed.value.hash, parsed.value.part);
  if (!mp3) {
    return jsonError("Audio part not found.", 404);
  }

  return new Response(new Uint8Array(mp3), {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Length": String(mp3.byteLength),
      "Cache-Control": "private, max-age=3600",
    },
  });
}
