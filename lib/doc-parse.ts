import type { DocStartResponse, DocStatusResponse } from "./contracts";

export async function startDocumentParse(): Promise<DocStartResponse> {
  throw new Error("Document AI parse is not implemented yet.");
}

export async function checkDocumentParse(): Promise<DocStatusResponse> {
  throw new Error("Document AI parse is not implemented yet.");
}
