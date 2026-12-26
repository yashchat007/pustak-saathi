import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../proxy";
import {
  allowVisitorMint,
  clientKeyFromRequest,
  consumePaidRouteQuota,
  isSameAppRequest,
  resetRateLimitMemoryForTests,
} from "../lib/rate-limit";
import { signVisitorId, VISITOR_MINT_HOUR_LIMIT } from "../lib/visitor-cookie";
import { testVisitorCookie } from "./http";

function requestWith(headers: Record<string, string>): Request {
  return new Request("http://127.0.0.1/api/summarize", {
    method: "POST",
    headers: {
      host: "127.0.0.1",
      ...headers,
    },
  });
}

describe("isSameAppRequest", () => {
  it("allows a matching Origin host", () => {
    assert.equal(
      isSameAppRequest(requestWith({ "sec-fetch-site": "same-origin", origin: "http://127.0.0.1" })),
      true,
    );
    assert.equal(isSameAppRequest(requestWith({ referer: "http://127.0.0.1/book" })), true);
  });

  it("allows the grok.bot proxy case when the browser marks the request same-origin", () => {
    const request = new Request("http://localhost:3000/api/summarize", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "x-forwarded-host": "pustak-saathi.apps.grok.bot",
        origin: "https://pustak-saathi.apps.grok.bot",
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(isSameAppRequest(request), true);
  });

  it("allows a configured forwarded host when Origin matches it", () => {
    const previous = process.env.APP_HOST;
    process.env.APP_HOST = "pustak-saathi.apps.grok.bot";
    try {
      const request = new Request("http://localhost:3000/api/summarize", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          "x-forwarded-host": "pustak-saathi.apps.grok.bot",
          origin: "https://pustak-saathi.apps.grok.bot",
        },
      });
      assert.equal(isSameAppRequest(request), true);
    } finally {
      if (previous === undefined) {
        delete process.env.APP_HOST;
      } else {
        process.env.APP_HOST = previous;
      }
    }
  });

  it("rejects a spoofed x-forwarded-host that is not the configured app host", () => {
    const request = new Request("http://localhost:3000/api/summarize", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "x-forwarded-host": "evil.example",
        origin: "https://evil.example",
      },
    });
    assert.equal(isSameAppRequest(request), false);
  });

  it("allows sec-fetch-site same-origin even when the host header is internal", () => {
    const request = new Request("http://localhost:3000/api/summarize", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        origin: "https://pustak-saathi.apps.grok.bot",
        "sec-fetch-site": "same-origin",
      },
    });
    assert.equal(isSameAppRequest(request), true);
  });

  it("rejects missing Origin and Referer when sec-fetch-site is absent", () => {
    assert.equal(isSameAppRequest(requestWith({})), false);
  });

  it("rejects a spoofed Origin that is not in the allowed host set", () => {
    assert.equal(
      isSameAppRequest(requestWith({ origin: "https://evil.example", host: "127.0.0.1" })),
      false,
    );
  });

  it("rejects cross-site callers", () => {
    assert.equal(
      isSameAppRequest(requestWith({ "sec-fetch-site": "cross-site", origin: "http://127.0.0.1" })),
      false,
    );
  });
});

describe("clientKeyFromRequest", () => {
  it("ignores spoofed forwarding headers and does not treat unsigned cookies as visitors", () => {
    const spoofed = clientKeyFromRequest(
      requestWith({
        "x-vercel-forwarded-for": "198.51.100.20",
        "x-forwarded-for": "203.0.113.10",
      }),
    );
    const otherSpoof = clientKeyFromRequest(requestWith({ "x-forwarded-for": "203.0.113.99" }));
    assert.equal(spoofed, otherSpoof);

    const first = clientKeyFromRequest(
      requestWith({ cookie: "pustak_vid=11111111-1111-4111-8111-111111111111" }),
    );
    const second = clientKeyFromRequest(
      requestWith({ cookie: "pustak_vid=22222222-2222-4222-8222-222222222222" }),
    );
    assert.equal(first, second);
    assert.equal(first, spoofed);
  });
});

describe("signed visitor cookies", () => {
  const originalKey = process.env.SARVAM_API_KEY;

  beforeEach(() => {
    process.env.SARVAM_API_KEY = "test-key";
    resetRateLimitMemoryForTests();
  });

  afterEach(() => {
    if (originalKey === undefined) {
      delete process.env.SARVAM_API_KEY;
    } else {
      process.env.SARVAM_API_KEY = originalKey;
    }
  });

  function signedCookie(id: string): string {
    const signed = signVisitorId(id);
    assert.ok(signed);
    return `pustak_vid=${signed}`;
  }

  it("gives a signed visitor an hourly allowance and does not let a random cookie reset it", async () => {
    const signed = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      cookie: signedCookie("11111111-1111-4111-8111-111111111111"),
    });
    for (let i = 0; i < 12; i += 1) {
      assert.equal((await consumePaidRouteQuota(signed, "tts")).ok, true);
    }
    assert.equal((await consumePaidRouteQuota(signed, "tts")).ok, false);

    const anonymous = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
    });
    const anonymousBlocked = await consumePaidRouteQuota(anonymous, "tts");
    assert.equal(anonymousBlocked.ok, false);
    if (!anonymousBlocked.ok) {
      assert.equal(anonymousBlocked.status, 401);
    }

    const random = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      cookie: "pustak_vid=22222222-2222-4222-8222-222222222222",
    });
    const blocked = await consumePaidRouteQuota(random, "tts");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 401);
    }

    const other = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      cookie: signedCookie("33333333-3333-4333-8333-333333333333"),
    });
    assert.equal((await consumePaidRouteQuota(other, "tts")).ok, true);
  });

  it("treats a forged signature as no cookie and rejects the request", async () => {
    const forged = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      cookie: "pustak_vid=11111111-1111-4111-8111-111111111111.not-a-signature",
    });
    const blocked = await consumePaidRouteQuota(forged, "tts");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 401);
    }
  });

  it("keeps the daily global cap after visitors rotate signed cookies", async () => {
    for (let visitor = 0; visitor < 5; visitor += 1) {
      const cookie = signedCookie(`44444444-4444-4444-8444-44444444444${visitor}`);
      const request = requestWith({
        "sec-fetch-site": "same-origin",
        origin: "http://127.0.0.1",
        cookie,
      });
      for (let call = 0; call < 12; call += 1) {
        assert.equal((await consumePaidRouteQuota(request, "tts")).ok, true);
      }
    }
    const extra = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      cookie: signedCookie("55555555-5555-4555-8555-555555555555"),
    });
    const blocked = await consumePaidRouteQuota(extra, "tts");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 429);
      assert.match(blocked.error, /daily limit/i);
    }
  });

  it("issues a signed cookie only on a page load and stops after the mint cap", async () => {
    const page = await proxy(
      new NextRequest("http://127.0.0.1/", { headers: { "sec-fetch-dest": "document" } }),
    );
    const issued = page.cookies.get("pustak_vid")?.value ?? "";
    assert.ok(issued.includes("."));
    assert.equal(clientKeyFromRequest(requestWith({ cookie: `pustak_vid=${issued}` })).length, 16);

    const api = await proxy(new NextRequest("http://127.0.0.1/api/summarize", { method: "POST" }));
    assert.equal(api.cookies.get("pustak_vid"), undefined);

    resetRateLimitMemoryForTests();
    for (let i = 0; i < VISITOR_MINT_HOUR_LIMIT; i += 1) {
      assert.equal(await allowVisitorMint(), true);
    }
    assert.equal(await allowVisitorMint(), false);
    const capped = await proxy(new NextRequest("http://127.0.0.1/"));
    assert.equal(capped.cookies.get("pustak_vid"), undefined);
  });
});

describe("consumePaidRouteQuota", () => {
  it("allows a normal same-origin request", async () => {
    resetRateLimitMemoryForTests();
    process.env.SARVAM_API_KEY = "test-key";
    const result = await consumePaidRouteQuota(
      requestWith({
        "sec-fetch-site": "same-origin",
        origin: "http://127.0.0.1",
        "x-forwarded-for": "203.0.113.10",
        cookie: testVisitorCookie(),
      }),
      "tts",
    );
    assert.equal(result.ok, true);
  });

  it("blocks a cross-site request", async () => {
    resetRateLimitMemoryForTests();
    const result = await consumePaidRouteQuota(
      requestWith({
        "sec-fetch-site": "cross-site",
        origin: "http://127.0.0.1",
        "x-forwarded-for": "203.0.113.10",
      }),
      "summarize",
    );
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.status, 403);
    }
  });

  it("blocks a caller after the hourly TTS limit", async () => {
    resetRateLimitMemoryForTests();
    process.env.SARVAM_API_KEY = "test-key";
    const request = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      "x-forwarded-for": "203.0.113.77",
      cookie: testVisitorCookie(),
    });

    for (let i = 0; i < 12; i += 1) {
      const allowed = await consumePaidRouteQuota(request, "tts");
      assert.equal(allowed.ok, true);
    }

    const blocked = await consumePaidRouteQuota(request, "tts");
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 429);
    }
  });
});
