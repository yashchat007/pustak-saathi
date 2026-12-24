import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  clientKeyFromRequest,
  consumePaidRouteQuota,
  isSameAppRequest,
  resetRateLimitMemoryForTests,
} from "../lib/rate-limit";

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

  it("rejects missing Origin and Referer, and mismatched hosts", () => {
    assert.equal(isSameAppRequest(requestWith({})), false);
    assert.equal(isSameAppRequest(requestWith({ "sec-fetch-site": "same-origin" })), false);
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
  it("prefers the platform forwarded address over a raw x-forwarded-for value", () => {
    const trusted = clientKeyFromRequest(
      requestWith({
        "x-vercel-forwarded-for": "198.51.100.20",
        "x-forwarded-for": "203.0.113.10",
      }),
    );
    const spoofed = clientKeyFromRequest(requestWith({ "x-forwarded-for": "203.0.113.10" }));
    assert.notEqual(trusted, spoofed);
  });
});

describe("consumePaidRouteQuota", () => {
  it("allows a normal same-origin request", async () => {
    resetRateLimitMemoryForTests();
    const result = await consumePaidRouteQuota(
      requestWith({
        "sec-fetch-site": "same-origin",
        origin: "http://127.0.0.1",
        "x-forwarded-for": "203.0.113.10",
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
    const request = requestWith({
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      "x-forwarded-for": "203.0.113.77",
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
