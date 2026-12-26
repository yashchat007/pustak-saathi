import { jsonError } from "@/lib/http";
import { requireSameAppRequest } from "@/lib/rate-limit";
import { readAudioPart } from "@/lib/tts";
import { validateAudioQuery } from "@/lib/validate";

function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) {
    return null;
  }
  const match = header.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match) {
    return null;
  }
  if (!match[1] && match[2]) {
    const suffix = Number(match[2]);
    if (!Number.isInteger(suffix) || suffix <= 0) {
      return null;
    }
    const start = Math.max(0, size - suffix);
    return { start, end: size - 1 };
  }
  const start = match[1] ? Number(match[1]) : 0;
  const end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= size) {
    return null;
  }
  return { start, end: Math.min(end, size - 1) };
}

export async function GET(request: Request): Promise<Response> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return jsonError(sameApp.error, sameApp.status);
  }

  const url = new URL(request.url);
  const parsed = validateAudioQuery(url.searchParams.get("hash"), url.searchParams.get("part"));
  if (!parsed.ok) {
    return jsonError(parsed.error, 400);
  }

  const mp3 = await readAudioPart(parsed.value.hash, parsed.value.part);
  if (!mp3) {
    return jsonError("Audio part not found.", 404);
  }

  const range = parseRange(request.headers.get("range"), mp3.byteLength);
  const headers = {
    "Content-Type": "audio/mpeg",
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
  };

  if (range) {
    const slice = mp3.subarray(range.start, range.end + 1);
    return new Response(new Uint8Array(slice), {
      status: 206,
      headers: {
        ...headers,
        "Content-Length": String(slice.byteLength),
        "Content-Range": `bytes ${range.start}-${range.end}/${mp3.byteLength}`,
      },
    });
  }

  return new Response(new Uint8Array(mp3), {
    status: 200,
    headers: {
      ...headers,
      "Content-Length": String(mp3.byteLength),
    },
  });
}
