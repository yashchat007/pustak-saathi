export type PdfTextItem = {
  str?: string;
  hasEOL?: boolean;
};

export const PDF_READ_ERROR =
  "यह PDF पढ़ी नहीं जा सकी। Could not read this PDF. Please try another file.";

export function joinPdfPageItems(items: Array<PdfTextItem | Record<string, unknown>>): string {
  let text = "";
  for (const item of items) {
    const value = "str" in item && typeof item.str === "string" ? item.str : "";
    if (!value && !("hasEOL" in item && item.hasEOL)) {
      continue;
    }
    text += value;
    if ("hasEOL" in item && item.hasEOL) {
      text += "\n";
    } else if (value) {
      text += " ";
    }
  }

  return text
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function joinPdfPages(pages: Array<{ pageNumber: number; text: string }>): string {
  return pages
    .filter((page) => page.text.trim().length > 0)
    .map((page) => `[Page ${page.pageNumber}]\n${page.text.trim()}`)
    .join("\n\n")
    .trim();
}

export function pdfReadErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!raw || /invalid pdf|pdf structure|missing pdf|password|corrupt|damaged/i.test(raw)) {
    return PDF_READ_ERROR;
  }
  return PDF_READ_ERROR;
}
