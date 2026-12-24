import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinPdfPageItems, joinPdfPages, PDF_READ_ERROR, pdfReadErrorMessage } from "../lib/pdf-text";
import { detectChapters, planSummaryChunks } from "../lib/text-utils";

describe("joinPdfPageItems", () => {
  it("keeps headings on their own line when pdf.js marks hasEOL", () => {
    const page = joinPdfPageItems([
      { str: "Chapter 1", hasEOL: true },
      { str: "The library opened at dawn.", hasEOL: true },
      { str: "Chapter 2", hasEOL: true },
      { str: "The children arrived with books.", hasEOL: false },
    ]);
    assert.equal(
      page,
      "Chapter 1\nThe library opened at dawn.\nChapter 2\nThe children arrived with books.",
    );

    const book = joinPdfPages([
      { pageNumber: 1, text: page },
      {
        pageNumber: 2,
        text: joinPdfPageItems([{ str: "Chapter 3", hasEOL: true }, { str: "The story ends.", hasEOL: true }]),
      },
    ]);
    assert.match(book, /\[Page 1\]\nChapter 1/);
    assert.match(book, /\[Page 2\]\nChapter 3/);
    const chapters = detectChapters(book);
    assert.equal(chapters.length, 3);
    assert.equal(planSummaryChunks(book).usedChapters, true);
  });
});

describe("pdfReadErrorMessage", () => {
  it("maps a broken PDF error to a Hindi and English message", () => {
    assert.equal(pdfReadErrorMessage(new Error("Invalid PDF structure.")), PDF_READ_ERROR);
    assert.match(PDF_READ_ERROR, /यह PDF पढ़ी नहीं जा सकी/);
    assert.match(PDF_READ_ERROR, /Could not read this PDF/);
  });
});
