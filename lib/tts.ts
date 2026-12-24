import { getMemoryAudioPart, getMemoryAudioPartCount, saveMemoryAudio } from "./audio-store";
import { getAudioPart, getCachedAudioPartCount, getCachedBook, saveAudioParts } from "./cache";
import type { TtsRequest, TtsResponse } from "./contracts";
import { synthesizeHindiMp3 } from "./sarvam";
import { chunkText, TTS_CHUNK_CHARS } from "./text-utils";

const MAX_MP3_BYTES = 4 * 1024 * 1024;

async function synthesizeChunk(text: string): Promise<Buffer[]> {
  const mp3 = await synthesizeHindiMp3(text);
  if (mp3.byteLength <= MAX_MP3_BYTES) {
    return [mp3];
  }
  if (text.length < 40) {
    return [mp3];
  }

  const midpoint = Math.floor(text.length / 2);
  const left = text.slice(0, midpoint).trim();
  const right = text.slice(midpoint).trim();
  const leftParts = left ? await synthesizeChunk(left) : [];
  const rightParts = right ? await synthesizeChunk(right) : [];
  return [...leftParts, ...rightParts];
}

async function hashPrefix(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

export async function readCachedSummaryAudio(request: TtsRequest): Promise<TtsResponse | null> {
  const storageHash =
    request.purpose === "answer"
      ? await hashPrefix(`${request.fileHash}:answer:${request.text}`)
      : request.fileHash;

  const cachedCount =
    (await getCachedAudioPartCount(storageHash)) ?? getMemoryAudioPartCount(storageHash);
  if (cachedCount && cachedCount > 0) {
    return { hash: storageHash, parts: cachedCount, cached: true };
  }
  return null;
}

export async function makeSummaryAudio(request: TtsRequest): Promise<TtsResponse> {
  const cached = await readCachedSummaryAudio(request);
  if (cached) {
    return cached;
  }

  const storageHash =
    request.purpose === "answer"
      ? await hashPrefix(`${request.fileHash}:answer:${request.text}`)
      : request.fileHash;

  if (request.purpose === "answer") {
    const chunks = chunkText(request.text, TTS_CHUNK_CHARS);
    if (chunks.length === 0) {
      throw new Error("Answer text is empty.");
    }
    const parts: Buffer[] = [];
    for (const chunk of chunks) {
      parts.push(...(await synthesizeChunk(chunk)));
    }
    const storedInDb = await saveAudioParts({
      fileHash: storageHash,
      title: request.title,
      summary: request.text,
      parts,
    });
    if (!storedInDb) {
      saveMemoryAudio(storageHash, parts);
    }
    return { hash: storageHash, parts: parts.length, cached: false };
  }

  const cachedBook = await getCachedBook(request.fileHash);
  const spokenText = cachedBook?.summary_hi?.trim() || request.text;
  const chunks = chunkText(spokenText, TTS_CHUNK_CHARS);
  if (chunks.length === 0) {
    throw new Error("Summary text is empty.");
  }

  const parts: Buffer[] = [];
  for (const chunk of chunks) {
    const chunkParts = await synthesizeChunk(chunk);
    parts.push(...chunkParts);
  }

  const storedInDb = await saveAudioParts({
    fileHash: request.fileHash,
    title: request.title,
    summary: spokenText,
    parts,
  });
  if (!storedInDb) {
    saveMemoryAudio(request.fileHash, parts);
  }

  return { hash: storageHash, parts: parts.length, cached: false };
}

export async function readAudioPart(fileHash: string, part: number): Promise<Buffer | null> {
  return (await getAudioPart(fileHash, part)) ?? getMemoryAudioPart(fileHash, part);
}
