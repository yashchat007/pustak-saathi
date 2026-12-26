import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { POST as docPost } from "../app/api/doc/route";
import { GET as docStatusGet } from "../app/api/doc/status/route";
import { extractParseText, validateScannedPdfUpload } from "../lib/doc-parse";
import { detectChapters } from "../lib/text-utils";
import { resetRateLimitMemoryForTests } from "../lib/rate-limit";
import { scannedPdfFitsLimits } from "../lib/pdf-limits";
import { testVisitorCookie } from "./http";

function sameOrigin(url: string, init?: RequestInit): Request {
  return new Request(url, {
    ...init,
    headers: {
      "sec-fetch-site": "same-origin",
      origin: "http://127.0.0.1",
      host: "127.0.0.1",
      "x-forwarded-for": "203.0.113.60",
      cookie: testVisitorCookie(),
      ...(init?.headers ?? {}),
    },
  });
}

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

beforeEach(() => {
  resetRateLimitMemoryForTests();
  process.env.SARVAM_API_KEY = "test-key";
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    delete process.env.SARVAM_API_KEY;
  } else {
    process.env.SARVAM_API_KEY = originalKey;
  }
});

describe("scanned PDF limits", () => {
  it("accepts a small short PDF and rejects a large or long one", () => {
    const small = new File([new Uint8Array(100)], "scan.pdf", { type: "application/pdf" });
    const large = new File([new Uint8Array(4 * 1024 * 1024 + 1)], "scan.pdf", { type: "application/pdf" });
    assert.equal(scannedPdfFitsLimits(small, 8), true);
    assert.equal(scannedPdfFitsLimits(small, 21), false);
    assert.equal(scannedPdfFitsLimits(large, 8), false);
    assert.equal(
      validateScannedPdfUpload({
        size: 100,
        mimeType: "application/pdf",
        filename: "scan.pdf",
        pageCount: 21,
      }).ok,
      false,
    );
  });
});

describe("extractParseText", () => {
  it("joins parse blocks in reading order", () => {
    const text = extractParseText({
      documents: [
        {
          pages: [
            {
              page_num: 1,
              blocks: [
                { text: "दूसरा वाक्य", reading_order: 2 },
                { text: "पहला वाक्य", reading_order: 1 },
              ],
            },
          ],
        },
      ],
    });
    assert.equal(text, "[Page 1]\nपहला वाक्य\nदूसरा वाक्य");
  });

  it("detects chapter headings at the top of scanned pages", () => {
    const text = extractParseText({
      documents: [
        {
          pages: [
            {
              page_num: 1,
              blocks: [
                { text: "Chapter 1", reading_order: 1, layout_tag: "section-title" },
                { text: "The library opened at dawn.", reading_order: 2 },
              ],
            },
            {
              page_num: 2,
              blocks: [
                { text: "Chapter 2", reading_order: 1, layout_tag: "section-title" },
                { text: "The children arrived with books.", reading_order: 2 },
              ],
            },
            {
              page_num: 3,
              blocks: [
                { text: "Chapter 3", reading_order: 1 },
                { text: "The story ends.", reading_order: 2 },
              ],
            },
          ],
        },
      ],
    });
    assert.match(text, /\[Page 1\]\nChapter 1/);
    assert.equal(detectChapters(text).length, 3);
  });
});

describe("document AI routes", () => {
  it("starts a parse job with mocked Sarvam fetch", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input, init) => {
      urls.push(String(input));
      const form = init?.body;
      assert.ok(form instanceof FormData);
      assert.equal(form.get("model"), "sarvam-vision-v1");
      assert.equal(form.get("language"), "hi-IN");
      return new Response(JSON.stringify({ job_id: "job_abc12345", status: "pending" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const form = new FormData();
    form.append("file", new File([new Uint8Array(32)], "scan.pdf", { type: "application/pdf" }));
    form.append("pageCount", "4");
    const response = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: form }));
    assert.equal(response.status, 200);
    const body = (await response.json()) as { job_id: string };
    assert.equal(body.job_id, "job_abc12345");
    assert.deepEqual(urls, ["https://api.sarvam.ai/doc-ai/v1/job/parse"]);
  });

  it("polls status and returns parsed text when the job is done", async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/status")) {
        return new Response(JSON.stringify({ status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          documents: [
            {
              pages: [{ page_num: 1, blocks: [{ text: "स्कैन किया गया पाठ", reading_order: 1 }] }],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const response = await docStatusGet(
      sameOrigin("http://127.0.0.1/api/doc/status?job_id=job_abc12345"),
    );
    assert.equal(response.status, 200);
    const body = (await response.json()) as { status: string; text?: string };
    assert.equal(body.status, "completed");
    assert.equal(body.text, "[Page 1]\nस्कैन किया गया पाठ");
    assert.deepEqual(urls, [
      "https://api.sarvam.ai/doc-ai/v1/job/job_abc12345/status",
      "https://api.sarvam.ai/doc-ai/v1/job/job_abc12345/results",
    ]);
  });

  it("rejects a scanned PDF over the page limit", async () => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(32)], "scan.pdf", { type: "application/pdf" }));
    form.append("pageCount", "21");
    const response = await docPost(sameOrigin("http://127.0.0.1/api/doc", { method: "POST", body: form }));
    assert.equal(response.status, 400);
    const body = (await response.json()) as { error: string };
    assert.match(body.error, /4 MB and 20 pages/);
  });
});
