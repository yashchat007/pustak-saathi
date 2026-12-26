import { parseOutputLanguage, type OutputLanguageId } from "@/lib/languages";

const STORAGE_KEY = "pustak_saathi_resolution_2027_v1";

export const GOAL_MINUTE_OPTIONS = [5, 10, 15, 20, 30] as const;
export type GoalMinutes = (typeof GOAL_MINUTE_OPTIONS)[number];

export type LastBookEntry = {
  title: string;
  sampleId?: string;
  fileHash?: string;
  chapterIdx?: number;
  pageIdx?: number;
  language: OutputLanguageId;
  readProgress: number;
  updatedAt: string;
};

export type BookPosition = {
  chapterIdx: number;
  pageIdx: number;
  updatedAt: string;
};

export type ResolutionState = {
  goalMinutes: GoalMinutes;
  dailyMinutes: Record<string, number>;
  lastBook: LastBookEntry | null;
  completedChapters?: Record<string, number[]>;
  bookPositions?: Record<string, BookPosition>;
};

const EMPTY_RESOLUTION: ResolutionState = {
  goalMinutes: 10,
  dailyMinutes: {},
  lastBook: null,
  completedChapters: {},
  bookPositions: {},
};

export function resolutionDateStamp(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function isGoalMinutes(value: unknown): value is GoalMinutes {
  return value === 5 || value === 10 || value === 15 || value === 20 || value === 30;
}

function sanitize(raw: unknown): ResolutionState {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_RESOLUTION, dailyMinutes: {}, completedChapters: {}, bookPositions: {} };
  }
  const value = raw as Partial<ResolutionState>;
  const goalMinutes: GoalMinutes = isGoalMinutes(value.goalMinutes) ? value.goalMinutes : 10;
  const dailyMinutes: Record<string, number> = {};
  if (value.dailyMinutes && typeof value.dailyMinutes === "object") {
    for (const [key, mins] of Object.entries(value.dailyMinutes)) {
      if (typeof key === "string" && /^\d{4}-\d{2}-\d{2}$/.test(key) && typeof mins === "number" && Number.isFinite(mins) && mins >= 0) {
        dailyMinutes[key] = Math.min(240, Math.round(mins * 10) / 10);
      }
    }
  }
  let lastBook: LastBookEntry | null = null;
  if (value.lastBook && typeof value.lastBook === "object" && typeof value.lastBook.title === "string" && value.lastBook.title.trim()) {
    lastBook = {
      title: value.lastBook.title.trim().slice(0, 120),
      sampleId: typeof value.lastBook.sampleId === "string" ? value.lastBook.sampleId : undefined,
      fileHash: typeof value.lastBook.fileHash === "string" ? value.lastBook.fileHash : undefined,
      chapterIdx:
        typeof value.lastBook.chapterIdx === "number" && Number.isInteger(value.lastBook.chapterIdx) && value.lastBook.chapterIdx >= 0
          ? value.lastBook.chapterIdx
          : undefined,
      pageIdx:
        typeof value.lastBook.pageIdx === "number" && Number.isInteger(value.lastBook.pageIdx) && value.lastBook.pageIdx >= 0
          ? value.lastBook.pageIdx
          : undefined,
      language: parseOutputLanguage(value.lastBook.language),
      readProgress:
        typeof value.lastBook.readProgress === "number" && Number.isFinite(value.lastBook.readProgress)
          ? Math.max(0, Math.min(100, Math.round(value.lastBook.readProgress)))
          : 0,
      updatedAt: typeof value.lastBook.updatedAt === "string" ? value.lastBook.updatedAt : "",
    };
  }
  const completedChapters: Record<string, number[]> = {};
  if (value.completedChapters && typeof value.completedChapters === "object") {
    for (const [hash, list] of Object.entries(value.completedChapters)) {
      if (typeof hash === "string" && Array.isArray(list)) {
        const clean = Array.from(
          new Set(
            list.filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 500),
          ),
        ).sort((a, b) => a - b);
        if (clean.length > 0) {
          completedChapters[hash] = clean;
        }
      }
    }
  }
  const bookPositions: Record<string, BookPosition> = {};
  if (value.bookPositions && typeof value.bookPositions === "object") {
    for (const [hash, pos] of Object.entries(value.bookPositions)) {
      if (typeof hash === "string" && pos && typeof pos === "object") {
        const ch = (pos as Partial<BookPosition>).chapterIdx;
        const pg = (pos as Partial<BookPosition>).pageIdx;
        if (
          typeof ch === "number" &&
          Number.isInteger(ch) &&
          ch >= 0 &&
          typeof pg === "number" &&
          Number.isInteger(pg) &&
          pg >= 0
        ) {
          bookPositions[hash] = {
            chapterIdx: ch,
            pageIdx: pg,
            updatedAt: typeof (pos as Partial<BookPosition>).updatedAt === "string" ? String((pos as Partial<BookPosition>).updatedAt) : "",
          };
        }
      }
    }
  }
  return { goalMinutes, dailyMinutes, lastBook, completedChapters, bookPositions };
}

function writeResolutionState(state: ResolutionState): ResolutionState {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Storage may be unavailable in private browsing mode.
    }
  }
  return state;
}

export function readResolutionState(): ResolutionState {
  if (typeof window === "undefined") {
    return { ...EMPTY_RESOLUTION, dailyMinutes: {}, completedChapters: {}, bookPositions: {} };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...EMPTY_RESOLUTION, dailyMinutes: {}, completedChapters: {}, bookPositions: {} };
    }
    return sanitize(JSON.parse(raw));
  } catch {
    return { ...EMPTY_RESOLUTION, dailyMinutes: {}, completedChapters: {}, bookPositions: {} };
  }
}

export function updateGoalMinutes(mins: GoalMinutes): ResolutionState {
  const current = readResolutionState();
  return writeResolutionState({ ...current, goalMinutes: mins });
}

export function addReadingMinutes(mins: number, now: Date = new Date()): ResolutionState {
  if (!Number.isFinite(mins) || mins <= 0) {
    return readResolutionState();
  }
  const current = readResolutionState();
  const stamp = resolutionDateStamp(now);
  const nextDaily = { ...current.dailyMinutes };
  const keys = Object.keys(nextDaily).sort();
  if (keys.length > 35) {
    for (const stale of keys.slice(0, keys.length - 35)) {
      delete nextDaily[stale];
    }
  }
  nextDaily[stamp] = Math.min(240, Math.round(((nextDaily[stamp] ?? 0) + mins) * 10) / 10);
  return writeResolutionState({ ...current, dailyMinutes: nextDaily });
}

export function saveLastBookState(entry: Omit<LastBookEntry, "updatedAt">, now: Date = new Date()): ResolutionState {
  const current = readResolutionState();
  const next: ResolutionState = {
    ...current,
    lastBook: {
      ...entry,
      readProgress: Math.max(0, Math.min(100, Math.round(entry.readProgress))),
      updatedAt: now.toISOString(),
    },
  };
  return writeResolutionState(next);
}

export function saveBookPosition(
  fileHash: string,
  chapterIdx: number,
  pageIdx: number,
  now: Date = new Date(),
): ResolutionState {
  if (!fileHash) {
    return readResolutionState();
  }
  const current = readResolutionState();
  const nextPositions = { ...(current.bookPositions ?? {}) };
  nextPositions[fileHash] = {
    chapterIdx: Math.max(0, Math.floor(chapterIdx)),
    pageIdx: Math.max(0, Math.floor(pageIdx)),
    updatedAt: now.toISOString(),
  };
  return writeResolutionState({ ...current, bookPositions: nextPositions });
}

export function getBookPosition(state: ResolutionState, fileHash?: string): BookPosition | null {
  if (!fileHash) {
    return null;
  }
  return state.bookPositions?.[fileHash] ?? null;
}

export function markChapterCompleted(fileHash: string, chapterIdx: number): ResolutionState {
  if (!fileHash || !Number.isInteger(chapterIdx) || chapterIdx < 0) {
    return readResolutionState();
  }
  const current = readResolutionState();
  const completed = current.completedChapters ?? {};
  const existing = completed[fileHash] ?? [];
  if (existing.includes(chapterIdx)) {
    return current;
  }
  const updated = [...existing, chapterIdx].sort((a, b) => a - b);
  return writeResolutionState({
    ...current,
    completedChapters: { ...completed, [fileHash]: updated },
  });
}

export function toggleChapterCompleted(fileHash: string, chapterIdx: number): ResolutionState {
  if (!fileHash || !Number.isInteger(chapterIdx) || chapterIdx < 0) {
    return readResolutionState();
  }
  const current = readResolutionState();
  const completed = current.completedChapters ?? {};
  const existing = completed[fileHash] ?? [];
  const next = existing.includes(chapterIdx)
    ? existing.filter((idx) => idx !== chapterIdx)
    : [...existing, chapterIdx].sort((a, b) => a - b);
  return writeResolutionState({
    ...current,
    completedChapters: { ...completed, [fileHash]: next },
  });
}

export function getCompletedChapters(state: ResolutionState, fileHash?: string): number[] {
  if (!fileHash) {
    return [];
  }
  return state.completedChapters?.[fileHash] ?? [];
}

export type WeekdayProgress = {
  stamp: string;
  index: number;
  minutes: number;
  active: boolean;
  isToday: boolean;
};

export function getWeekDaysProgress(state: ResolutionState, now: Date = new Date()): WeekdayProgress[] {
  const todayStamp = resolutionDateStamp(now);
  const jsDay = now.getDay();
  const mondayOffset = jsDay === 0 ? -6 : 1 - jsDay;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + mondayOffset);
  const result: WeekdayProgress[] = [];
  for (let i = 0; i < 7; i += 1) {
    const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
    const stamp = resolutionDateStamp(day);
    const minutes = state.dailyMinutes[stamp] ?? 0;
    result.push({
      stamp,
      index: i,
      minutes,
      active: minutes > 0,
      isToday: stamp === todayStamp,
    });
  }
  return result;
}
