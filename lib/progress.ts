import type { ProgressRecord, ProgressSaveRequest } from "./contracts";

export async function saveProgress(input: ProgressSaveRequest): Promise<ProgressRecord> {
  void input;
  throw new Error("Progress saving is not implemented yet.");
}

export async function loadProgress(userId: string): Promise<ProgressRecord[]> {
  void userId;
  throw new Error("Progress loading is not implemented yet.");
}
