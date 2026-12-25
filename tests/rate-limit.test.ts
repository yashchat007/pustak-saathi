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
  it("ignores spoofed forwarding headers and keys the visitor cookie", () => {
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
    assert.notEqual(first, second);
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
