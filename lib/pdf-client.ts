"use client";

import {
  EMPTY_PDF_TEXT,
  MAX_PDF_BYTES,
  MAX_SCANNED_PDF_BYTES,
  MAX_SCANNED_PDF_PAGES,
  PDF_TOO_BIG,
  SCANNED_PDF_TOO_BIG,
  pdfFitsSizeLimit,
  scannedPdfFitsLimits,
} from "./pdf-limits";
import { joinPdfPageItems, joinPdfPages, pdfReadErrorMessage } from "./pdf-text";
import { isTextUsable } from "./text-utils";

export {
  EMPTY_PDF_TEXT,
  MAX_PDF_BYTES,
  MAX_SCANNED_PDF_BYTES,
  MAX_SCANNED_PDF_PAGES,
  PDF_TOO_BIG,
  SCANNED_PDF_TOO_BIG,
  pdfFitsSizeLimit,
  scannedPdfFitsLimits,
};
export { PDF_READ_ERROR, pdfReadErrorMessage } from "./pdf-text";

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

export async function hashPdfFile(file: File): Promise<{ fileHash: string; buffer: ArrayBuffer }> {
  const buffer = await file.arrayBuffer();
  return { fileHash: await sha256Prefix(buffer), buffer };
}

export async function extractPdfText(
  file: File,
  existing?: { fileHash: string; buffer: ArrayBuffer },
): Promise<PdfExtractResult> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const hashed = existing ?? (await hashPdfFile(file));
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(hashed.buffer) });
  try {
    const pdf = await loadingTask.promise;

    const pages: Array<{ pageNumber: number; text: string }> = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      const pageText = joinPdfPageItems(content.items);
      if (pageText) {
        pages.push({ pageNumber, text: pageText });
      }
    }

    const text = joinPdfPages(pages);
    return {
      text,
      pageCount: pdf.numPages,
      fileHash: hashed.fileHash,
      usable: isTextUsable(text),
    };
  } catch (error) {
    throw new Error(pdfReadErrorMessage(error));
  } finally {
    await loadingTask.destroy();
  }
}
