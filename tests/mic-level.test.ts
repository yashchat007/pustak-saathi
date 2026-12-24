import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { micLevelFromTimeDomain, scaleMicRms, smoothMicLevel } from "../lib/mic-level";

describe("micLevelFromTimeDomain", () => {
  it("returns 0 for silence", () => {
    const silence = new Uint8Array(32).fill(128);
    assert.equal(micLevelFromTimeDomain(silence), 0);
    assert.equal(scaleMicRms(0), 0);
    assert.equal(scaleMicRms(0.009), 0);
  });

  it("scales typical speech RMS 0.1 into the 0.4 to 0.8 range", () => {
    const level = scaleMicRms(0.1);
    assert.ok(level >= 0.4 && level <= 0.8);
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
