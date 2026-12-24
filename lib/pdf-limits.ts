export const MAX_SCANNED_PDF_BYTES = 4 * 1024 * 1024;
export const MAX_SCANNED_PDF_PAGES = 20;
export const SCANNED_PDF_TOO_BIG =
  "This scanned PDF is too big to read (limit about 4 MB and 20 pages). Please upload a smaller part of the book, or try a sample book.";

export function scannedPdfFitsLimits(file: { size: number }, pageCount: number): boolean {
  return file.size <= MAX_SCANNED_PDF_BYTES && pageCount <= MAX_SCANNED_PDF_PAGES;
}
