import { getMemoryAudioPart, getMemoryAudioPartCount, saveMemoryAudio } from "./audio-store";
import {
  getAudioPart,
  getCachedAudioPartCount,
  getCachedBook,
  getCachedLangBook,
  saveAudioParts,
  saveDetachedAudioParts,
  saveLangAudioMeta,
} from "./cache";
import type { TtsRequest, TtsResponse } from "./contracts";
import { DEFAULT_OUTPUT_LANGUAGE, parseOutputLanguage } from "./languages";
import { getMemoryExtractedText, getMemoryLangAudio, getMemoryTitle, saveMemoryLangAudio } from "./memory-cache";
import { cleanUserFacingText } from "./script-clean";
import { shareInflight } from "./inflight";
import { synthesizeMp3 } from "./sarvam";
import { chunkText, TTS_CHUNK_CHARS } from "./text-utils";

const MAX_MP3_BYTES = 4 * 1024 * 1024;

async function synthesizeChunk(text: string, language: string): Promise<Buffer[]> {
  const mp3 = await synthesizeMp3(text, parseOutputLanguage(language));
  if (mp3.byteLength <= MAX_MP3_BYTES) {
    return [mp3];
  }
  if (text.length < 40) {
    return [mp3];
  }

  const midpoint = Math.floor(text.length / 2);
  const left = text.slice(0, midpoint).trim();
  const right = text.slice(midpoint).trim();
  const leftParts = left ? await synthesizeChunk(left, language) : [];
  const rightParts = right ? await synthesizeChunk(right, language) : [];
  return [...leftParts, ...rightParts];
}

async function hashPrefix(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

export async function summaryAudioStorageHash(
  fileHash: string,
  languageRaw?: string,
): Promise<string> {
  const language = parseOutputLanguage(languageRaw);
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    return fileHash;
  }
  return hashPrefix(`${fileHash}:lang:${language}`);
}

export async function answerAudioStorageHash(
  fileHash: string,
  text: string,
  languageRaw?: string,
): Promise<string> {
  const language = parseOutputLanguage(languageRaw);
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    return hashPrefix(`${fileHash}:answer:${text}`);
  }
  return hashPrefix(`${fileHash}:answer:${language}:${text}`);
}

export async function readCachedSummaryAudio(request: TtsRequest): Promise<TtsResponse | null> {
  const language = parseOutputLanguage(request.language);
  const storageHash =
    request.purpose === "answer"
      ? await answerAudioStorageHash(request.fileHash, request.text, language)
      : await summaryAudioStorageHash(request.fileHash, language);

  const cachedCount =
    (await getCachedAudioPartCount(storageHash)) ?? getMemoryAudioPartCount(storageHash);
  if (cachedCount && cachedCount > 0) {
    return { hash: storageHash, parts: cachedCount, cached: true };
  }

  if (request.purpose !== "answer" && language !== DEFAULT_OUTPUT_LANGUAGE) {
    const langCached = await getCachedLangBook(request.fileHash, language);
    if (langCached?.audio_hash && langCached.audio_parts > 0) {
      return { hash: langCached.audio_hash, parts: langCached.audio_parts, cached: true };
    }
    const memoryAudio = getMemoryLangAudio(request.fileHash, language);
    if (memoryAudio) {
      return { hash: memoryAudio.audioHash, parts: memoryAudio.audioParts, cached: true };
    }
  }

  return null;
}

export async function makeSummaryAudio(request: TtsRequest): Promise<TtsResponse> {
  const cached = await readCachedSummaryAudio(request);
  if (cached) {
    return cached;
  }

  const language = parseOutputLanguage(request.language);
  const storageHash =
    request.purpose === "answer"
      ? await answerAudioStorageHash(request.fileHash, request.text, language)
      : await summaryAudioStorageHash(request.fileHash, language);

  return shareInflight(`tts:${storageHash}`, async () => {
    const again = await readCachedSummaryAudio(request);
    if (again) {
      return again;
    }
    return synthesizeAndStoreAudio(request, language, storageHash);
  });
}

async function synthesizeAndStoreAudio(
  request: TtsRequest,
  language: string,
  storageHash: string,
): Promise<TtsResponse> {
  if (request.purpose === "answer") {
    const chunks = chunkText(request.text, TTS_CHUNK_CHARS);
    if (chunks.length === 0) {
      throw new Error("Answer text is empty.");
    }
    const parts: Buffer[] = [];
    for (const chunk of chunks) {
      parts.push(...(await synthesizeChunk(chunk, language)));
    }
    const storedInDb = await saveDetachedAudioParts(storageHash, parts);
    if (!storedInDb) {
      saveMemoryAudio(storageHash, parts);
    }
    return { hash: storageHash, parts: parts.length, cached: false };
  }

  let spokenText = request.text;
  if (language === DEFAULT_OUTPUT_LANGUAGE) {
    const cachedBook = await getCachedBook(request.fileHash);
    spokenText = cachedBook?.summary_hi?.trim() || request.text;
  } else {
    const cachedBook = await getCachedLangBook(request.fileHash, language);
    spokenText = cachedBook?.summary?.trim() || request.text;
  }
  const book = await getCachedBook(request.fileHash);
  spokenText = cleanUserFacingText(
    spokenText,
    language,
    book?.extracted_text?.trim() || getMemoryExtractedText(request.fileHash) || "",
    book?.title?.trim() || getMemoryTitle(request.fileHash) || request.title || "",
  );

  const chunks = chunkText(spokenText, TTS_CHUNK_CHARS);
  if (chunks.length === 0) {
    throw new Error("Summary text is empty.");
  }

  const parts: Buffer[] = [];
  for (const chunk of chunks) {
    const chunkParts = await synthesizeChunk(chunk, language);
    parts.push(...chunkParts);
  }

  const storedInDb =
    language === DEFAULT_OUTPUT_LANGUAGE
      ? await saveAudioParts({
          fileHash: storageHash,
          title: request.title,
          summary: spokenText,
          parts,
        })
      : await saveDetachedAudioParts(storageHash, parts);
  if (!storedInDb) {
    saveMemoryAudio(storageHash, parts);
  }

  if (language !== DEFAULT_OUTPUT_LANGUAGE) {
    await saveLangAudioMeta(request.fileHash, language, storageHash, parts.length);
    saveMemoryLangAudio(request.fileHash, language, storageHash, parts.length);
  }

  return { hash: storageHash, parts: parts.length, cached: false };
}

export async function readAudioPart(fileHash: string, part: number): Promise<Buffer | null> {
  return (await getAudioPart(fileHash, part)) ?? getMemoryAudioPart(fileHash, part);
}
