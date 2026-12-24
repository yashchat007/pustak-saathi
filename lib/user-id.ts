const STORAGE_KEY = "pustak-saathi-user-id";

export function getAnonymousUserId(): string {
  if (typeof window === "undefined") {
    return "";
  }
  const existing = window.localStorage.getItem(STORAGE_KEY)?.trim();
  if (existing) {
    return existing;
  }
  const created = crypto.randomUUID();
  window.localStorage.setItem(STORAGE_KEY, created);
  return created;
}
