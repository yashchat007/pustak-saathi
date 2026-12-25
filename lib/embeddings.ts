import { deleteChunkEmbeddings, getChunkEmbeddings, saveChunkEmbedding } from "./cache";
import { getMemoryEmbeddings, saveMemoryEmbeddings } from "./memory-cache";
import { shareInflight } from "./inflight";
import { SarvamConfigError, SarvamRequestError, sarvamFetch, statusForSarvamError } from "./sarvam";

const SARVAM_EMBEDDINGS_URL = "https://api.sarvam.ai/v2/embeddings";
export const EMBEDDING_MODEL = "embeddinggemma-2";
export const EMBEDDING_DIMS = 768;
export const DOCUMENT_PREFIX = "title: none | text: ";
export const QUERY_PREFIX = "task: search result | query: ";
const EMBED_BATCH = 32;

type EmbeddingsResponse = {
  data?: Array<{
    index?: number;
    embedding?: number[];
  }>;
};

function readApiKey(): string {
  const key = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!key) {
    throw new SarvamConfigError("SARVAM_API_KEY is not set.");
  }
  return key;
}

function asVector(value: unknown): number[] | null {
  if (!Array.isArray(value) || value.length !== EMBEDDING_DIMS) {
    return null;
  }
  const vector = value.map((item) => Number(item));
  if (vector.some((item) => !Number.isFinite(item))) {
    return null;
  }
  return vector;
}

export function cosineSimilarity(left: number[], right: number[]): number {
  const length = Math.min(left.length, right.length);
  let sum = 0;
  for (let index = 0; index < length; index += 1) {
    sum += (left[index] ?? 0) * (right[index] ?? 0);
  }
  return sum;
}

export function rankChunksByEmbedding(
  queryVector: number[],
  chunks: string[],
  vectors: number[][],
  topN: number,
): string[] {
  return chunks
    .map((chunk, index) => ({
      chunk,
      index,
      score: cosineSimilarity(queryVector, vectors[index] ?? []),
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, topN)
    .map((item) => item.chunk)
    .filter((chunk) => chunk.length > 0);
}

async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }
  const apiKey = readApiKey();
  const response = await sarvamFetch(SARVAM_EMBEDDINGS_URL, {
    method: "POST",
    headers: {
      "api-subscription-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: EMBEDDING_MODEL,
      input: texts,
    }),
  });

  let payload: EmbeddingsResponse | null = null;
  try {
    payload = (await response.json()) as EmbeddingsResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const mapped = statusForSarvamError(
      new SarvamRequestError("Could not rank the book by meaning.", response.status),
    );
    throw new SarvamRequestError(
      response.status === 402 || response.status === 401 || response.status === 403 || response.status === 429
        ? mapped.message
        : "Could not rank the book by meaning.",
      response.status >= 400 && response.status < 600 ? response.status : 502,
    );
  }

  const rows = [...(payload?.data ?? [])].sort(
    (left, right) => (left.index ?? 0) - (right.index ?? 0),
  );
  if (rows.length !== texts.length) {
    throw new SarvamRequestError("Sarvam returned the wrong number of embeddings.", 502);
  }
  return rows.map((row) => {
    const vector = asVector(row.embedding);
    if (!vector) {
      throw new SarvamRequestError("Sarvam returned an invalid embedding.", 502);
    }
    return vector;
  });
}

async function embedInBatches(texts: string[]): Promise<number[][]> {
  const vectors: number[][] = [];
  for (let start = 0; start < texts.length; start += EMBED_BATCH) {
    const batch = texts.slice(start, start + EMBED_BATCH);
    vectors.push(...(await embedTexts(batch)));
  }
  return vectors;
}

function parseStoredEmbedding(value: unknown): number[] | null {
  if (typeof value === "string") {
    try {
      return asVector(JSON.parse(value) as unknown);
    } catch {
      return null;
    }
  }
  return asVector(value);
}

export async function chunkEmbeddingsReady(fileHash: string, chunkCount: number): Promise<boolean> {
  if (chunkCount < 1) {
    return false;
  }
  const memory = getMemoryEmbeddings(fileHash);
  if (memory && memory.length === chunkCount) {
    return true;
  }
  const stored = await getChunkEmbeddings(fileHash);
  if (stored.length !== chunkCount) {
    return false;
  }
  return stored.every((row) => Boolean(parseStoredEmbedding(row.embedding)));
}

export async function loadOrCreateChunkEmbeddings(
  fileHash: string,
  chunks: string[],
): Promise<number[][] | null> {
  if (chunks.length === 0) {
    return null;
  }

  const memory = getMemoryEmbeddings(fileHash);
  if (memory && memory.length === chunks.length) {
    return memory;
  }

  const stored = await getChunkEmbeddings(fileHash);
  if (stored.length === chunks.length) {
    const vectors = stored.map((row) => parseStoredEmbedding(row.embedding));
    if (vectors.every((vector): vector is number[] => Boolean(vector))) {
      saveMemoryEmbeddings(fileHash, vectors);
      return vectors;
    }
  }

  return shareInflight(`embed:${fileHash}:${chunks.length}`, async () => {
    const memoryAgain = getMemoryEmbeddings(fileHash);
    if (memoryAgain && memoryAgain.length === chunks.length) {
      return memoryAgain;
    }

    try {
      if (stored.length > 0) {
        await deleteChunkEmbeddings(fileHash);
      }
      const vectors = await embedInBatches(chunks.map((chunk) => `${DOCUMENT_PREFIX}${chunk}`));
      saveMemoryEmbeddings(fileHash, vectors);
      for (const [index, vector] of vectors.entries()) {
        await saveChunkEmbedding(fileHash, index, vector);
      }
      return vectors;
    } catch {
      return null;
    }
  });
}

export async function embedQuestion(question: string): Promise<number[] | null> {
  try {
    const [vector] = await embedTexts([`${QUERY_PREFIX}${question}`]);
    return vector ?? null;
  } catch {
    return null;
  }
}
