import { getCachedBook, saveSummary } from "./cache";
import type { SummarizeRequest, SummarizeResponse } from "./contracts";
import { getMemorySummary, saveMemorySummary } from "./memory-cache";
import { createHindiChatCompletion } from "./sarvam";

const CHUNK_SYSTEM =
  "Write a short, clear summary in Hindi (Devanagari). Keep it faithful to the source. Do not add a title or commentary.";

const COMBINE_SYSTEM =
  "Combine these partial Hindi summaries into one short, clear Hindi summary in Devanagari. Keep the important points and remove repetition. Stay within about 2,000 to 2,500 characters.";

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
    maxTokens: 1500,
  });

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
