import { readFile } from "node:fs/promises";
import path from "node:path";
import { sha256PrefixFromText } from "./hash";
import { normalizePageMarkers } from "./text-utils";

const SAMPLE_FILES = ["eidgah.txt", "pride-and-prejudice.txt"] as const;

type SampleIndex = {
  byHash: Map<string, string>;
};

const globalSamples = globalThis as typeof globalThis & { __pustakSamples?: SampleIndex };

async function sampleIndex(): Promise<SampleIndex> {
  if (globalSamples.__pustakSamples) {
    return globalSamples.__pustakSamples;
  }

  const byHash = new Map<string, string>();
  for (const file of SAMPLE_FILES) {
    const raw = await readFile(path.join(process.cwd(), "public", "samples", file), "utf8");
    const rawTrimmed = raw.trim();
    const lf = rawTrimmed.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const text = normalizePageMarkers(lf);
    if (!text) {
      continue;
    }
    byHash.set(await sha256PrefixFromText(text), text);
    const rawNormalized = normalizePageMarkers(rawTrimmed);
    if (rawNormalized && rawNormalized !== text) {
      byHash.set(await sha256PrefixFromText(rawNormalized), text);
    }
  }
  globalSamples.__pustakSamples = { byHash };
  return globalSamples.__pustakSamples;
}

export async function sampleTextForHash(fileHash: string): Promise<string | null> {
  const index = await sampleIndex();
  return index.byHash.get(fileHash) ?? null;
}

export function resetSampleIndexForTests(): void {
  delete globalSamples.__pustakSamples;
}
