"use client";

import { isTextUsable } from "./text-utils";

export const MAX_SCANNED_PDF_BYTES = 4 * 1024 * 1024;
export const MAX_SCANNED_PDF_PAGES = 20;
export const SCANNED_PDF_TOO_BIG =
  "This scanned PDF is too big to read (limit about 4 MB and 20 pages). Please upload a smaller part of the book, or try a sample book.";

export type PdfExtractResult = {
  text: string;
  pageCount: number;
  fileHash: string;
  usable: boolean;
};

async function sha256Prefix(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return hex.slice(0, 12);
}

export async function extractPdfText(file: File): Promise<PdfExtractResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const buffer = await file.arrayBuffer();
  const fileHash = await sha256Prefix(buffer);
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;

  const pages: string[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (pageText) {
      pages.push(`[Page ${pageNumber}] ${pageText}`);
    }
  }

  const text = pages.join("\n\n").trim();
  return {
    text,
    pageCount: pdf.numPages,
    fileHash,
    usable: isTextUsable(text),
  };
}

export function scannedPdfFitsLimits(file: File, pageCount: number): boolean {
  return file.size <= MAX_SCANNED_PDF_BYTES && pageCount <= MAX_SCANNED_PDF_PAGES;
}
