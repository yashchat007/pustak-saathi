type MemoryAudio = {
  parts: Buffer[];
};

type GlobalAudio = {
  parts?: Map<string, MemoryAudio>;
};

const globalAudio = globalThis as typeof globalThis & { __pustakAudio?: GlobalAudio };

function memoryStore(): Map<string, MemoryAudio> {
  globalAudio.__pustakAudio ??= {};
  globalAudio.__pustakAudio.parts ??= new Map();
  return globalAudio.__pustakAudio.parts;
}

export function saveMemoryAudio(fileHash: string, parts: Buffer[]): void {
  memoryStore().set(fileHash, { parts });
}

export function getMemoryAudioPart(fileHash: string, part: number): Buffer | null {
  return memoryStore().get(fileHash)?.parts[part] ?? null;
}

export function getMemoryAudioPartCount(fileHash: string): number | null {
  const entry = memoryStore().get(fileHash);
  return entry ? entry.parts.length : null;
}

export function clearMemoryAudio(fileHash: string): void {
  memoryStore().delete(fileHash);
}

export function resetMemoryAudioForTests(): void {
  globalAudio.__pustakAudio = { parts: new Map() };
}
