import { createHash } from "node:crypto";
import { query } from "./db";
import { readSignedVisitorId, VISITOR_COOKIE, VISITOR_MINT_HOUR_LIMIT } from "./visitor-cookie";

export type PaidRouteKind =
  | "summarize"
  | "tts"
  | "quiz"
  | "grade"
  | "transcribe"
  | "ask"
  | "translate"
  | "doc"
  | "prepare"
  | "cache";

type LimitRule = {
  ipHour: number;
  globalDay: number;
};

const RULES: Record<PaidRouteKind, LimitRule> = {
  summarize: { ipHour: 40, globalDay: 200 },
  tts: { ipHour: 12, globalDay: 60 },
  quiz: { ipHour: 20, globalDay: 100 },
  grade: { ipHour: 60, globalDay: 400 },
  transcribe: { ipHour: 30, globalDay: 300 },
  ask: { ipHour: 20, globalDay: 150 },
  translate: { ipHour: 20, globalDay: 100 },
  doc: { ipHour: 8, globalDay: 40 },
  prepare: { ipHour: 12, globalDay: 60 },
  cache: { ipHour: 30, globalDay: 200 },
};

type MemoryBucket = {
  count: number;
  resetAt: number;
};

type GlobalRate = {
  buckets?: Map<string, MemoryBucket>;
};

const globalRate = globalThis as typeof globalThis & { __pustakRate?: GlobalRate };

function memoryBuckets(): Map<string, MemoryBucket> {
  globalRate.__pustakRate ??= {};
  globalRate.__pustakRate.buckets ??= new Map();
  return globalRate.__pustakRate.buckets;
}

function hourWindowStart(now = Date.now()): Date {
  return new Date(Math.floor(now / 3_600_000) * 3_600_000);
}

function dayWindowStart(now = Date.now()): Date {
  const date = new Date(now);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function firstHeaderValue(value: string | null): string {
  return value?.split(",")[0]?.trim() ?? "";
}

function cookieValue(request: Request, name: string): string {
  const header = request.headers.get("cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) {
      return decodeURIComponent(rest.join("=")).trim();
    }
  }
  return "";
}

export function visitorCookieValue(request: Request): string {
  return cookieValue(request, VISITOR_COOKIE);
}

export function visitorIdFromRequest(request: Request): string | null {
  const value = visitorCookieValue(request);
  return value ? readSignedVisitorId(value) : null;
}

export function visitorCookieIsForged(request: Request): boolean {
  const value = visitorCookieValue(request);
  return Boolean(value) && !readSignedVisitorId(value);
}

export function clientKeyFromRequest(request: Request): string {
  const visitor = visitorIdFromRequest(request);
  const raw = visitor || "anonymous";
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

export async function allowVisitorMint(): Promise<boolean> {
  return allow("visitor:mint", VISITOR_MINT_HOUR_LIMIT, hourWindowStart(), 3_600_000);
}

function configuredAppHosts(): Set<string> {
  const hosts = new Set<string>();
  for (const raw of [process.env.APP_HOST, process.env.NEXT_PUBLIC_APP_URL]) {
    const value = raw?.trim() ?? "";
    if (!value) {
      continue;
    }
    try {
      const host = value.includes("://") ? new URL(value).host : value;
      if (host) {
        hosts.add(host.toLowerCase());
      }
    } catch {
      hosts.add(value.toLowerCase());
    }
  }
  return hosts;
}

function allowedHosts(request: Request): Set<string> {
  const hosts = new Set<string>();
  const host = request.headers.get("host")?.trim().toLowerCase() ?? "";
  const urlHost = new URL(request.url).host.toLowerCase();
  if (host) {
    hosts.add(host);
  }
  if (urlHost) {
    hosts.add(urlHost);
  }

  const forwardedHost = firstHeaderValue(request.headers.get("x-forwarded-host")).toLowerCase();
  if (forwardedHost && configuredAppHosts().has(forwardedHost)) {
    hosts.add(forwardedHost);
  }
  return hosts;
}

function headerHost(value: string | null): string | null {
  if (!value) {
    return null;
  }
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

export function isSameAppRequest(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site")?.trim().toLowerCase() ?? "";
  if (site === "same-origin" || site === "none") {
    return true;
  }
  if (site) {
    return false;
  }

  const allowed = allowedHosts(request);
  const origin = headerHost(request.headers.get("origin"));
  if (origin) {
    return allowed.has(origin);
  }
  const referer = headerHost(request.headers.get("referer"));
  if (referer) {
    return allowed.has(referer);
  }
  return false;
}

function hitMemory(bucket: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const store = memoryBuckets();
  const current = store.get(bucket);
  if (!current || current.resetAt <= now) {
    store.set(bucket, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) {
    return false;
  }
  current.count += 1;
  return true;
}

async function hitDatabase(bucket: string, windowStart: Date, limit: number): Promise<boolean | null> {
  const rows = await query<{ count: number }>(
    `INSERT INTO rate_limits (bucket, window_start, count)
     VALUES ($1, $2, 1)
     ON CONFLICT (bucket, window_start)
     DO UPDATE SET count = rate_limits.count + 1
     WHERE rate_limits.count < $3
     RETURNING count`,
    [bucket, windowStart.toISOString(), limit],
  );
  if (rows === null) {
    return null;
  }
  return rows.length > 0;
}

async function allow(bucket: string, limit: number, windowStart: Date, windowMs: number): Promise<boolean> {
  const dbResult = await hitDatabase(bucket, windowStart, limit);
  if (dbResult !== null) {
    return dbResult;
  }
  return hitMemory(bucket, limit, windowMs);
}

export function requireSameAppRequest(
  request: Request,
): { ok: true } | { ok: false; error: string; status: number } {
  if (!isSameAppRequest(request)) {
    return { ok: false, error: "This request did not come from the app.", status: 403 };
  }
  return { ok: true };
}

export async function consumePaidRouteQuota(
  request: Request,
  kind: PaidRouteKind,
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const sameApp = requireSameAppRequest(request);
  if (!sameApp.ok) {
    return sameApp;
  }

  if (visitorCookieIsForged(request)) {
    return {
      ok: false,
      error: "Too many requests from this browser. Please wait and try again.",
      status: 429,
    };
  }

  const rules = RULES[kind];
  const client = clientKeyFromRequest(request);
  const hourStart = hourWindowStart();
  const dayStart = dayWindowStart();

  const ipAllowed = await allow(`${kind}:ip:${client}`, rules.ipHour, hourStart, 3_600_000);
  if (!ipAllowed) {
    return {
      ok: false,
      error: "Too many requests from this browser. Please wait and try again.",
      status: 429,
    };
  }

  const globalAllowed = await allow(`${kind}:global`, rules.globalDay, dayStart, 86_400_000);
  if (!globalAllowed) {
    return {
      ok: false,
      error: "The daily limit for new summaries and audio has been reached. Please try again tomorrow.",
      status: 429,
    };
  }

  return { ok: true };
}

export function resetRateLimitMemoryForTests(): void {
  memoryBuckets().clear();
}
