import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { REVIEW_FIXED_DELAY_MS, REVIEW_FIXED_MESSAGE } from "../lib/review-copy";

describe("Devanagari font coverage", () => {
  it("bundles Noto Sans Devanagari and inherits it on form controls", async () => {
    const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
    const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

    assert.match(layout, /Noto_Sans_Devanagari/);
    assert.match(layout, /subsets:\s*\["latin", "devanagari"\]/);
    assert.match(layout, /display:\s*"swap"/);
    assert.match(layout, /--font-devanagari/);
    assert.match(css, /font-family:\s*var\(--font-body\),\s*var\(--font-devanagari\)/);
    assert.match(css, /button,\s*input,\s*textarea,\s*select\s*\{\s*font:\s*inherit;/);
    assert.match(css, /\.status \{[\s\S]*?--font-devanagari/);
    assert.match(css, /\.quiz-label \{[\s\S]*?--font-devanagari/);
  });
});

describe("Sarvam attribution", () => {
  it("shows a subtle Powered by Sarvam AI line", async () => {
    const home = await readFile(new URL("../components/HomeApp.tsx", import.meta.url), "utf8");
    const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");
    assert.match(home, /Powered by Sarvam AI/);
    assert.match(home, /powered-by/);
    assert.match(css, /\.powered-by \{/);
  });
});

describe("missed-question confirmation", () => {
  it("uses a Hindi-first confirmation before removing a fixed question", async () => {
    const review = await readFile(new URL("../components/ReviewMissed.tsx", import.meta.url), "utf8");
    assert.equal(REVIEW_FIXED_MESSAGE, "सही किया — सूची से हटा दिया।");
    assert.equal(REVIEW_FIXED_DELAY_MS, 2000);
    assert.match(review, /REVIEW_FIXED_MESSAGE/);
    assert.match(review, /REVIEW_FIXED_DELAY_MS/);
  });
});
