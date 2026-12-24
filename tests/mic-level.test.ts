import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { micLevelFromTimeDomain, scaleMicRms, smoothMicLevel } from "../lib/mic-level";

describe("micLevelFromTimeDomain", () => {
  it("returns 0 for silence", () => {
    const silence = new Uint8Array(32).fill(128);
    assert.equal(micLevelFromTimeDomain(silence), 0);
    assert.equal(scaleMicRms(0), 0);
    assert.equal(scaleMicRms(0.009), 0);
    assert.equal(scaleMicRms(0.01), 0);
  });

  it("boosts normal speech so RMS 0.05 is about 0.6 and 0.1 is about 0.9", () => {
    const quietSpeech = scaleMicRms(0.05);
    const normalSpeech = scaleMicRms(0.1);
    assert.ok(quietSpeech >= 0.5);
    assert.ok(Math.abs(quietSpeech - 0.6) < 0.02);
    assert.ok(normalSpeech >= 0.5);
    assert.ok(Math.abs(normalSpeech - 0.9) < 0.02);
  });

  it("clips loud speech to 1", () => {
    assert.equal(scaleMicRms(0.5), 1);
    const loud = new Uint8Array(32).fill(255);
    assert.equal(micLevelFromTimeDomain(loud), 1);
  });

  it("smooths successive levels", () => {
    assert.equal(smoothMicLevel(0, 1), 0.3);
    assert.ok(smoothMicLevel(0.3, 1) > 0.3);
  });
});
