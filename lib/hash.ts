async function sha256Prefix(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 12);
}

export async function sha256PrefixFromText(text: string): Promise<string> {
  return sha256Prefix(new TextEncoder().encode(text));
}

export async function sha256PrefixFromBytes(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  return sha256Prefix(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
}
