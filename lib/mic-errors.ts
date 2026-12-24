export const MIC_PERMISSION_ERROR =
  "माइक की अनुमति नहीं मिली। Microphone permission is needed for voice answers.";

export const MIC_GENERIC_ERROR = "माइक चालू नहीं हो सका। Could not start the microphone.";

export function micStartErrorMessage(error: unknown): string {
  const name =
    error instanceof Error
      ? error.name
      : typeof error === "object" && error !== null && "name" in error
        ? String((error as { name?: unknown }).name ?? "")
        : "";
  if (name === "NotAllowedError") {
    return MIC_PERMISSION_ERROR;
  }
  return MIC_GENERIC_ERROR;
}
