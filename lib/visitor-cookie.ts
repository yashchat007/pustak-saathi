import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

export const VISITOR_COOKIE = "pustak_vid";
export const VISITOR_MINT_HOUR_LIMIT = 40;

const VISITOR_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function signingKey(): Buffer | null {
  const secret = process.env.SARVAM_API_KEY?.trim() ?? "";
  if (!secret) {
    return null;
  }
  return createHmac("sha256", secret).update("pustak-saathi-visitor-v1").digest();
}

function signatureFor(id: string, key: Buffer): string {
  return createHmac("sha256", key).update(id.toLowerCase()).digest("base64url");
}

export function signVisitorId(id: string): string | null {
  const key = signingKey();
  if (!key || !VISITOR_ID_PATTERN.test(id)) {
    return null;
  }
  const normalized = id.toLowerCase();
  return `${normalized}.${signatureFor(normalized, key)}`;
}

export function readSignedVisitorId(value: string): string | null {
  const separator = value.lastIndexOf(".");
  if (separator <= 0) {
    return null;
  }
  const id = value.slice(0, separator).toLowerCase();
  const signature = value.slice(separator + 1);
  const key = signingKey();
  if (!key || !VISITOR_ID_PATTERN.test(id) || !signature) {
    return null;
  }
  const expected = signatureFor(id, key);
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return null;
  }
  return id;
}

export function mintSignedVisitorCookie(): string | null {
  return signVisitorId(randomUUID());
}

export function isDocumentNavigation(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return false;
  }
  const pathname = new URL(request.url).pathname;
  if (pathname !== "/" && pathname !== "") {
    return false;
  }
  const dest = request.headers.get("sec-fetch-dest")?.trim().toLowerCase() ?? "";
  if (dest) {
    return dest === "document";
  }
  return true;
}
