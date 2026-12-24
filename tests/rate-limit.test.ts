import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  consumePaidRouteQuota,
  isSameAppRequest,
  resetRateLimitMemoryForTests,
} from "../lib/rate-limit";

function requestWith(headers: Record<string, string>): Request {
  return new Request("http://127.0.0.1/api/summarize", {
    method: "POST",
    headers,
  });
}

describe("isSameAppRequest", () => {
  it("allows same-origin and missing fetch metadata", () => {
    assert.equal(isSameAppRequest(requestWith({ "sec-fetch-site": "same-origin" })), true);
    assert.equal(isSameAppRequest(requestWith({})), true);
  });

  it("rejects cross-site callers", () => {
    assert.equal(isSameAppRequest(requestWith({ "sec-fetch-site": "cross-site" })), false);
  });
});

describe("consumePaidRouteQuota", () => {
  it("allows a normal same-origin request", async () => {
    resetRateLimitMemoryForTests();
    const result = await consumePaidRouteQuota(
      requestWith({
        "sec-fetch-site": "same-origin",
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
