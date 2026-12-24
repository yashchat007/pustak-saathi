export function nextAudioPart(part: number, parts: number): number | null {
  if (part + 1 < parts) {
    return part + 1;
  }
  return null;
}
