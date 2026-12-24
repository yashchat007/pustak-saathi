import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { micLevelFromTimeDomain } from "../lib/mic-level";

describe("micLevelFromTimeDomain", () => {
  it("returns 0 for silence", () => {
    const silence = new Uint8Array(32).fill(128);
    assert.equal(micLevelFromTimeDomain(silence), 0);
  });

  it("returns a value between 0 and 1 that rises with louder samples", () => {
    const quiet = new Uint8Array(32).fill(140);
    const loud = new Uint8Array(32).fill(200);
    const quietLevel = micLevelFromTimeDomain(quiet);
    const loudLevel = micLevelFromTimeDomain(loud);
    assert.ok(quietLevel > 0 && quietLevel < 1);
    assert.ok(loudLevel > quietLevel);
    assert.ok(loudLevel <= 1);
  });
});
