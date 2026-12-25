import { bilingual, uiCopy } from "./ui-copy";

export const MIC_PERMISSION_ERROR =
  "माइक की अनुमति नहीं मिली। Microphone permission is needed for voice answers.";

export const MIC_GENERIC_ERROR = "माइक चालू नहीं हो सका। Could not start the microphone.";

export function micStartErrorMessage(error: unknown, language?: string): string {
  const name =
    error instanceof Error
      ? error.name
      : typeof error === "object" && error !== null && "name" in error
        ? String((error as { name?: unknown }).name ?? "")
        : "";
  const copy = uiCopy(language);
  if (name === "NotAllowedError") {
    return bilingual(copy.micPermission, "Microphone permission is needed for voice answers.");
  }
  return bilingual(copy.micGeneric, "Could not start the microphone.");
}
