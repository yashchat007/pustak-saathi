import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, it } from "node:test";
import { REVIEW_FIXED_DELAY_MS, REVIEW_FIXED_MESSAGE } from "../lib/review-copy";
import { uiCopy } from "../lib/ui-copy";

async function collectSourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(path)));
    } else if (/\.(ts|tsx|css)$/.test(entry.name)) {
      files.push(path);
    }
  }
  return files;
}

describe("Devanagari font coverage", () => {
  it("bundles Noto Sans Devanagari and inherits it on form controls", async () => {
    const layout = await readFile(new URL("../app/layout.tsx", import.meta.url), "utf8");
    const css = await readFile(new URL("../app/globals.css", import.meta.url), "utf8");

    assert.match(layout, /Noto_Sans_Devanagari/);
    assert.match(layout, /Noto_Sans_Bengali/);
    assert.match(layout, /Noto_Sans_Tamil/);
    assert.match(layout, /Noto_Sans_Telugu/);
    assert.match(layout, /Noto_Sans_Gujarati/);
    assert.match(layout, /Noto_Sans_Kannada/);
    assert.match(layout, /Noto_Sans_Malayalam/);
    assert.match(layout, /Noto_Sans_Gurmukhi/);
    assert.match(layout, /Noto_Sans_Oriya/);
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
    assert.equal(REVIEW_FIXED_MESSAGE, "सही किया - सूची से हटा दिया।");
    assert.doesNotMatch(REVIEW_FIXED_MESSAGE, /—/);
    assert.equal(REVIEW_FIXED_DELAY_MS, 2000);
    assert.match(review, /reviewFixed/);
    assert.equal(REVIEW_FIXED_MESSAGE, uiCopy("hi").reviewFixed);
    assert.match(review, /REVIEW_FIXED_DELAY_MS/);
  });

  it("keeps user-visible UI strings free of em dashes", async () => {
    const roots = ["app", "components", "lib"].map((name) => join(process.cwd(), name));
    const files = (await Promise.all(roots.map((root) => collectSourceFiles(root)))).flat();
    for (const file of files) {
      const source = await readFile(file, "utf8");
      assert.doesNotMatch(source, /—/, `${file} still contains an em dash`);
    }
  });
});
