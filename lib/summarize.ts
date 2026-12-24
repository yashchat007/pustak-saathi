import { getCachedBook, getCachedChunkSummary, saveChunkSummary, saveSummary } from "./cache";
import type { SummarizeRequest, SummarizeResponse } from "./contracts";
import { sha256PrefixFromText } from "./hash";
import {
  getMemoryChunkSummary,
  getMemorySummary,
  saveMemoryChunkSummary,
  saveMemorySummary,
} from "./memory-cache";
import { createHindiChatCompletion } from "./sarvam";

const CHUNK_SYSTEM =
  "Write a short, clear summary in Hindi (Devanagari). Keep it faithful to the source. Do not add a title or commentary. Use at most about 150 words.";

const COMBINE_SYSTEM =
  "Combine these partial Hindi summaries into one short, clear Hindi summary in Devanagari. Keep the important points and remove repetition. Stay within about 2,000 to 2,500 characters.";

export async function chunkSummaryKey(text: string): Promise<string> {
  return sha256PrefixFromText(text);
}

export async function readCachedSummary(request: SummarizeRequest): Promise<SummarizeResponse | null> {
  if (request.final && request.fileHash) {
    const cached = await getCachedBook(request.fileHash);
    if (cached?.summary_hi) {
      return { summary: cached.summary_hi, cached: true };
    }
    const memorySummary = getMemorySummary(request.fileHash);
    if (memorySummary) {
      return { summary: memorySummary, cached: true };
    }
  }

  const chunkHash = await chunkSummaryKey(request.text);
  const cachedChunk = (await getCachedChunkSummary(chunkHash)) || getMemoryChunkSummary(chunkHash);
  if (cachedChunk) {
    return { summary: cachedChunk, cached: true };
  }
  return null;
}

export async function summarizeBookText(request: SummarizeRequest): Promise<SummarizeResponse> {
  const cached = await readCachedSummary(request);
  if (cached) {
    return cached;
  }

  const summary = await createHindiChatCompletion({
    system: request.mode === "combine" ? COMBINE_SYSTEM : CHUNK_SYSTEM,
    user: request.text,
    maxTokens: request.mode === "combine" ? 1500 : 400,
  });

  const chunkHash = await chunkSummaryKey(request.text);
  await saveChunkSummary(chunkHash, summary);
  saveMemoryChunkSummary(chunkHash, summary);

  if (request.final && request.fileHash) {
    await saveSummary({
      fileHash: request.fileHash,
      title: request.title,
      summary,
    });
    saveMemorySummary(request.fileHash, summary);
  }

  return { summary, cached: false };
}
