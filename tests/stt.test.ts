import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { filenameForAudio, normalizeAudioMime, transcribeAnswer, validateAudioUpload } from "../lib/stt";

const originalFetch = globalThis.fetch;
const originalKey = process.env.SARVAM_API_KEY;

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalKey === undefined) {
    delete process.env.SARVAM_API_KEY;
  } else {
    process.env.SARVAM_API_KEY = originalKey;
  }
});

describe("filenameForAudio", () => {
  it("keeps Chrome webm and Safari mp4 names", () => {
    assert.equal(filenameForAudio("audio/webm", "answer.webm"), "answer.webm");
    assert.equal(filenameForAudio("audio/mp4", "answer.mp4"), "answer.mp4");
    assert.equal(filenameForAudio("audio/mp4"), "answer.mp4");
    assert.equal(filenameForAudio("audio/webm"), "answer.webm");
  });
});

describe("validateAudioUpload", () => {
  it("rejects empty or oversized audio", () => {
    assert.equal(validateAudioUpload({ size: 0, mimeType: "audio/webm", filename: "answer.webm" }).ok, false);
    assert.equal(
      validateAudioUpload({ size: 5 * 1024 * 1024, mimeType: "audio/webm", filename: "answer.webm" }).ok,
      false,
    );
  });
});

describe("transcribeAnswer", () => {
  it("sends the original filename to Saaras", async () => {
    process.env.SARVAM_API_KEY = "test-key";
    let seenName = "";
    let seenModel = "";
    globalThis.fetch = (async (_input, init) => {
      const body = init?.body;
      assert.ok(body instanceof FormData);
      const file = body.get("file");
      assert.ok(file instanceof File);
      seenName = file.name;
      seenModel = String(body.get("model"));
      return new Response(JSON.stringify({ transcript: "राम" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const transcript = await transcribeAnswer({
      bytes: Buffer.from("fake-audio"),
      filename: "answer.webm",
      mimeType: "audio/webm",
    });
    assert.equal(transcript, "राम");
    assert.equal(seenName, "answer.webm");
    assert.equal(seenModel, "saaras:v4");
  });

  it("strips codec parameters from the MIME type sent to Saaras", async () => {
    process.env.SARVAM_API_KEY = "test-key";
    let seenType = "";
    globalThis.fetch = (async (_input, init) => {
      const body = init?.body;
      assert.ok(body instanceof FormData);
      const file = body.get("file");
      assert.ok(file instanceof File);
      seenType = file.type;
      return new Response(JSON.stringify({ transcript: "राम" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    await transcribeAnswer({
      bytes: Buffer.from("fake-audio"),
      filename: "answer.webm",
      mimeType: "audio/webm;codecs=opus",
    });
    assert.equal(seenType, "audio/webm");
    assert.equal(normalizeAudioMime("audio/webm;codecs=opus"), "audio/webm");
  });
});
