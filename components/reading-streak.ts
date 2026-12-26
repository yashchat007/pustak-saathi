import { parseOutputLanguage, type OutputLanguageId } from "@/lib/languages";

const STORAGE_KEY = "pustak_saathi_reading_streak_v1";

export const STREAK_MIN_SESSIONS = 3;
export const STREAK_MIN_DAYS = 2;

export type ReadingStreakState = {
  totalSessions: number;
  streakDays: number;
  lastActiveDate: string;
  recentBookKeys: string[];
};

const EMPTY_STATE: ReadingStreakState = {
  totalSessions: 0,
  streakDays: 0,
  lastActiveDate: "",
  recentBookKeys: [],
};

function dateStamp(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function yesterdayStamp(now: Date): string {
  const prev = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return dateStamp(prev);
}

function sanitize(raw: unknown): ReadingStreakState {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_STATE, recentBookKeys: [] };
  }
  const value = raw as Partial<ReadingStreakState>;
  const totalSessions =
    typeof value.totalSessions === "number" && Number.isFinite(value.totalSessions) && value.totalSessions >= 0
      ? Math.floor(value.totalSessions)
      : 0;
  const streakDays =
    typeof value.streakDays === "number" && Number.isFinite(value.streakDays) && value.streakDays >= 0
      ? Math.floor(value.streakDays)
      : 0;
  const lastActiveDate = typeof value.lastActiveDate === "string" ? value.lastActiveDate : "";
  const recentBookKeys = Array.isArray(value.recentBookKeys)
    ? value.recentBookKeys.filter((entry): entry is string => typeof entry === "string").slice(-30)
    : [];
  return { totalSessions, streakDays, lastActiveDate, recentBookKeys };
}

export function readReadingStreak(): ReadingStreakState {
  if (typeof window === "undefined") {
    return { ...EMPTY_STATE, recentBookKeys: [] };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...EMPTY_STATE, recentBookKeys: [] };
    }
    return sanitize(JSON.parse(raw));
  } catch {
    return { ...EMPTY_STATE, recentBookKeys: [] };
  }
}

export function recordReadingSession(bookKey: string, now: Date = new Date()): ReadingStreakState {
  const current = readReadingStreak();
  const normalizedKey = bookKey.trim();
  if (!normalizedKey) {
    return current;
  }
  const today = dateStamp(now);
  const entryKey = `${today}::${normalizedKey}`;
  if (current.recentBookKeys.includes(entryKey)) {
    return current;
  }

  let nextStreakDays = 1;
  if (current.lastActiveDate === today) {
    nextStreakDays = Math.max(1, current.streakDays);
  } else if (current.lastActiveDate === yesterdayStamp(now)) {
    nextStreakDays = Math.max(1, current.streakDays) + 1;
  }

  const next: ReadingStreakState = {
    totalSessions: current.totalSessions + 1,
    streakDays: nextStreakDays,
    lastActiveDate: today,
    recentBookKeys: [...current.recentBookKeys, entryKey].slice(-30),
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage may be unavailable in private browsing mode.
    }
  }
  return next;
}

export function shouldShowStreakBadge(state: ReadingStreakState): boolean {
  return state.totalSessions >= STREAK_MIN_SESSIONS || state.streakDays >= STREAK_MIN_DAYS;
}

const DAY_LABELS: Record<OutputLanguageId, (count: number) => string> = {
  hi: (n) => `${n} दिन`,
  bn: (n) => `${n} দিন`,
  ta: (n) => `${n} நாட்கள்`,
  te: (n) => `${n} రోజులు`,
  gu: (n) => `${n} દિવસ`,
  kn: (n) => `${n} ದಿನ`,
  ml: (n) => `${n} ദിവസം`,
  mr: (n) => `${n} दिवस`,
  pa: (n) => `${n} ਦਿਨ`,
  od: (n) => `${n} ଦିନ`,
};

const SESSION_LABELS: Record<OutputLanguageId, (count: number) => string> = {
  hi: (n) => `${n} सत्र`,
  bn: (n) => `${n} সেশন`,
  ta: (n) => `${n} அமர்வு`,
  te: (n) => `${n} సెషన్లు`,
  gu: (n) => `${n} સત્ર`,
  kn: (n) => `${n} ಅಧಿವೇಶನ`,
  ml: (n) => `${n} സെഷൻ`,
  mr: (n) => `${n} सत्रे`,
  pa: (n) => `${n} ਸੈਸ਼ਨ`,
  od: (n) => `${n} ଅଧିବେଶନ`,
};

export function streakBadgeLabel(language: string, state: ReadingStreakState): string {
  const id = parseOutputLanguage(language);
  if (state.streakDays >= STREAK_MIN_DAYS) {
    return DAY_LABELS[id](state.streakDays);
  }
  return SESSION_LABELS[id](state.totalSessions);
}

const LOOP_COMPLETE_LABELS: Record<OutputLanguageId, string> = {
  hi: "पूरा पाठ चक्र पूरा हुआ!",
  bn: "পুরো পড়ার চক্র সম্পূর্ণ!",
  ta: "முழு வாசிப்பு சுழற்சி முடிந்தது!",
  te: "పూర్తి చదువు చక్రం పూర్తయింది!",
  gu: "સંપૂર્ણ વાંચન ચક્ર પૂર્ણ!",
  kn: "ಪೂರ್ಣ ಓದುವ ಚಕ್ರ ಪೂರ್ಣಗೊಂಡಿದೆ!",
  ml: "പൂർണ്ണ വായന ചക്രം പൂർത്തിയായി!",
  mr: "संपूर्ण वाचन चक्र पूर्ण झाले!",
  pa: "ਪੂਰਾ ਪੜ੍ਹਨ ਚੱਕਰ ਪੂਰਾ ਹੋਇਆ!",
  od: "ସମ୍ପୂର୍ଣ୍ଣ ପଠନ ଚକ୍ର ସମ୍ପୂର୍ଣ୍ଣ!",
};

const QUIZ_CELEBRATE_LABELS: Record<OutputLanguageId, string> = {
  hi: "शाबाश! क्विज़ पूरी हुई",
  bn: "দারুণ! কুইজ সম্পূর্ণ হয়েছে",
  ta: "அருமை! வினாடி வினா முடிந்தது",
  te: "బాగుంది! క్విజ్ పూర్తయింది",
  gu: "શાબાશ! ક્વિઝ પૂર્ણ થઈ",
  kn: "ಅದ್ಭುತ! ಕ್ವಿಜ್ ಪೂರ್ಣಗೊಂಡಿದೆ",
  ml: "മികച്ചത്! ക്വിസ് പൂർത്തിയായി",
  mr: "शाब्बास! क्विझ पूर्ण झाली",
  pa: "ਸ਼ਾਬਾਸ਼! ਕੁਇਜ਼ ਪੂਰੀ ਹੋਈ",
  od: "ବଢ଼ିଆ! କୁଇଜ୍ ସମ୍ପୂର୍ଣ୍ଣ ହେଲା",
};

export function loopCompleteLabel(language: string): string {
  return LOOP_COMPLETE_LABELS[parseOutputLanguage(language)];
}

export function quizCelebrationLabel(language: string): string {
  return QUIZ_CELEBRATE_LABELS[parseOutputLanguage(language)];
}

const RETAKE_QUIZ_LABELS: Record<OutputLanguageId, string> = {
  hi: "फिर से क्विज़ दें",
  bn: "আবার কুইজ দিন",
  ta: "வினாடி வினாவை மீண்டும் எழுதுங்கள்",
  te: "క్విజ్ మళ్ళీ రాయండి",
  gu: "ફરીથી ક્વિઝ આપો",
  kn: "ಮತ್ತೆ ಕ್ವಿಜ್ ತೆಗೆದುಕೊಳ್ಳಿ",
  ml: "ക്വിസ് വീണ്ടും എഴുതുക",
  mr: "पुन्हा क्विझ द्या",
  pa: "ਮੁੜ ਕੁਇਜ਼ ਦਿਓ",
  od: "ପୁଣି କୁଇଜ୍ ଦିଅନ୍ତୁ",
};

export function retakeQuizLabel(language: string): string {
  return RETAKE_QUIZ_LABELS[parseOutputLanguage(language)];
}
