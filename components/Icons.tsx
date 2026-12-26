import {
  OUTPUT_LANGUAGE_IDS,
  OUTPUT_LANGUAGES,
  languageFromQuestionText,
  parseOutputLanguage,
} from "@/lib/languages";

export function htmlLangFor(language: string): string {
  const id = parseOutputLanguage(language);
  return id === "od" ? "or" : id;
}

export function detectQuoteLang(quote: string, fallbackLanguage: string): string {
  const hasIndicScript = OUTPUT_LANGUAGE_IDS.some((id) => OUTPUT_LANGUAGES[id].script.test(quote));
  if (hasIndicScript) {
    const detected = languageFromQuestionText(quote);
    if (detected === "hi" && parseOutputLanguage(fallbackLanguage) === "mr") {
      return "mr";
    }
    return htmlLangFor(detected);
  }
  if (/[A-Za-z]/.test(quote)) {
    return "en";
  }
  return htmlLangFor(fallbackLanguage);
}

type IconProps = {
  className?: string;
  size?: number;
};

function SvgBase({
  className,
  size = 18,
  children,
  viewBox = "0 0 24 24",
}: IconProps & { children: React.ReactNode; viewBox?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={viewBox}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function BrandMarkIcon({ className, size = 28 }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="9" fill="#111111" />
      <path
        d="M8 11.2C10.8 10 13.6 10.3 16 12.1C18.4 10.3 21.2 10 24 11.2V21.8C21.2 20.6 18.4 20.9 16 22.7C13.6 20.9 10.8 20.6 8 21.8V11.2Z"
        stroke="#FAF7F2"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M16 12.1V22.7" stroke="#FAF7F2" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="22.8" cy="8.4" r="2.6" fill="#C8923A" />
    </svg>
  );
}

export function ArrowLeftIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </SvgBase>
  );
}

export function XIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </SvgBase>
  );
}

export function BookOpenSmallIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M2.5 5.5A4.5 4.5 0 0 1 7 4c2 0 3.7.8 5 2 1.3-1.2 3-2 5-2a4.5 4.5 0 0 1 4.5 1.5V19A4.5 4.5 0 0 0 17 17.5c-2 0-3.7.8-5 2-1.3-1.2-3-2-5-2A4.5 4.5 0 0 0 2.5 19Z" />
      <path d="M12 6v13.5" />
    </SvgBase>
  );
}

export function UploadBookIcon({ className, size = 24 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M12 16V4" />
      <path d="m7.5 8.5 4.5-4.5 4.5 4.5" />
      <path d="M4 15.5V18a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 18v-2.5" />
    </SvgBase>
  );
}

export function BookSpineIcon({ className, size = 18 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M4 19.5V5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2Z" />
      <path d="M6 17h13" />
      <path d="M8.5 7.5h7" />
      <path d="M8.5 11h4.5" />
    </SvgBase>
  );
}

export function HeadphonesIcon({ className, size = 17 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <rect x="3" y="13" width="4" height="7" rx="2" />
      <rect x="17" y="13" width="4" height="7" rx="2" />
    </SvgBase>
  );
}

export function PlayIcon({ className, size = 18 }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M8 5.4v13.2c0 .9 1 1.4 1.7.9l10.2-6.6c.7-.4.7-1.4 0-1.8L9.7 4.5C9 4 8 4.5 8 5.4Z" />
    </svg>
  );
}

export function PauseIcon({ className, size = 18 }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="6.5" y="5" width="4" height="14" rx="1.4" />
      <rect x="13.5" y="5" width="4" height="14" rx="1.4" />
    </svg>
  );
}

export function MicIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 10v1a7 7 0 0 0 14 0v-1" />
      <path d="M12 18v3" />
      <path d="M9 21h6" />
    </SvgBase>
  );
}

export function StopIcon({ className, size = 13 }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
    >
      <rect x="6" y="6" width="12" height="12" rx="2.5" />
    </svg>
  );
}

export function SparkAskIcon({ className, size = 17 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 21l1.8-5.1A8.5 8.5 0 1 1 21 11.5Z" />
      <path d="M12 7.8v4.8" />
      <path d="M12 15.6h.01" />
    </SvgBase>
  );
}

export function QuizCheckIcon({ className, size = 17 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="m8.5 12.2 2.4 2.4 4.8-5" />
    </SvgBase>
  );
}

export function BookmarkReviewIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4V4.5Z" />
    </SvgBase>
  );
}

export function TranslateIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="m5 8 6 6" />
      <path d="m4 14 6-6 2-3" />
      <path d="M2 5h12" />
      <path d="M7 2h1" />
      <path d="m22 22-5-10-5 10" />
      <path d="M14 18h6" />
    </SvgBase>
  );
}

export function OpenBookQuoteIcon({ className, size = 14 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M2.5 6.5C5.5 5 8.8 5.2 12 7.2C15.2 5.2 18.5 5 21.5 6.5V18.5C18.5 17 15.2 17.2 12 19.2C8.8 17.2 5.5 17 2.5 18.5V6.5Z" />
      <path d="M12 7.2V19.2" />
    </SvgBase>
  );
}

export function CheckCircleIcon({ className, size = 17 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.4 12.2 2.4 2.4 4.8-5" />
    </SvgBase>
  );
}

export function PartialCircleIcon({ className, size = 17 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 12h7" />
    </SvgBase>
  );
}

export function WrongCircleIcon({ className, size = 17 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <circle cx="12" cy="12" r="9" />
      <path d="m9.2 9.2 5.6 5.6" />
      <path d="m14.8 9.2-5.6 5.6" />
    </SvgBase>
  );
}

export function RefreshIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </SvgBase>
  );
}

export function ArrowRightIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </SvgBase>
  );
}

export function FileDocIcon({ className, size = 14 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6" />
      <path d="M9 17h4" />
    </SvgBase>
  );
}

export function SpinnerIcon({ className, size = 15 }: IconProps) {
  return (
    <svg
      className={className ? `${className} spin` : "spin"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" strokeOpacity="0.24" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}

export function ChevronDownIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="m6 9 6 6 6-6" />
    </SvgBase>
  );
}

export function FlameIcon({ className, size = 14 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M12 2.8c.5 3.1 4.2 5.1 4.2 9.1a4.2 4.2 0 1 1-8.4 0c0-1.6.7-3.1 1.7-4.2-.1 1.4.6 2.5 1.5 2.9-.1-2.5.4-5.4 1-7.8Z" />
    </SvgBase>
  );
}

export function CheckMiniIcon({ className, size = 12 }: IconProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.2 4.2L19 7.5" />
    </svg>
  );
}

export function SparkleBurstIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M12 3l1.9 5.3L19.2 10l-5.3 1.9L12 17.2l-1.9-5.3L4.8 10l5.3-1.7L12 3Z" />
      <path d="M19 16.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
    </SvgBase>
  );
}

export function VolumeOnIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.8a9 9 0 0 1 0 12.4" />
    </SvgBase>
  );
}

export function VolumeOffIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M11 5 6 9H3v6h3l5 4V5Z" />
      <path d="m16 9 5 6" />
      <path d="m21 9-5 6" />
    </SvgBase>
  );
}

export function PlayDemoIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <circle cx="12" cy="12" r="9.5" />
      <path d="m10 8.5 6 3.5-6 3.5V8.5Z" />
    </SvgBase>
  );
}

export function ShareIcon({ className, size = 14 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <circle cx="18" cy="5.5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
      <path d="m8.2 10.7 7.6-4" />
      <path d="m8.2 13.3 7.6 4" />
    </SvgBase>
  );
}

export function CopyIcon({ className, size = 14 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <rect x="9" y="9" width="11" height="11" rx="2.5" />
      <path d="M6 15H5.5A2.5 2.5 0 0 1 3 12.5v-7A2.5 2.5 0 0 1 5.5 3h7A2.5 2.5 0 0 1 15 5.5V6" />
    </SvgBase>
  );
}

export function CharacterMaskIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M4 5.5h16v6a8 8 0 0 1-16 0v-6Z" />
      <path d="M9 10h.01" />
      <path d="M15 10h.01" />
      <path d="M9.5 14a3.5 3.5 0 0 0 5 0" />
    </SvgBase>
  );
}

export function BrainRecallIcon({ className, size = 16 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <path d="M9.5 4a3.5 3.5 0 0 0-3.4 2.7A3 3 0 0 0 4 9.5c0 1.2.7 2.2 1.7 2.7a3.2 3.2 0 0 0-.2 1.1A3.2 3.2 0 0 0 8.7 16.5H12V4.5A2.5 2.5 0 0 0 9.5 4Z" />
      <path d="M14.5 4a3.5 3.5 0 0 1 3.4 2.7A3 3 0 0 1 20 9.5c0 1.2-.7 2.2-1.7 2.7.1.3.2.7.2 1.1a3.2 3.2 0 0 1-3.2 3.2H12V4.5A2.5 2.5 0 0 1 14.5 4Z" />
      <path d="M12 16.5V20" />
    </SvgBase>
  );
}

export function TargetGoalIcon({ className, size = 15 }: IconProps) {
  return (
    <SvgBase className={className} size={size}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.5" />
    </SvgBase>
  );
}

const SCRIPT_GLYPHS: Record<string, string> = {
  hi: "अ",
  bn: "অ",
  ta: "அ",
  te: "అ",
  gu: "અ",
  kn: "ಅ",
  ml: "അ",
  mr: "अ",
  pa: "ਅ",
  od: "ଅ",
};

export function AudioSilkRibbon({ playing = false, compact = false }: { playing?: boolean; compact?: boolean }) {
  const gradId = compact ? "silk-grad-compact" : "silk-grad-deck";
  return (
    <svg
      className={[
        "silk-ribbon",
        compact ? "is-compact" : "is-deck",
        playing ? "is-playing" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      viewBox={compact ? "0 0 44 20" : "0 0 92 24"}
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#D95D39" />
          <stop offset="52%" stopColor="#E88B38" />
          <stop offset="100%" stopColor="#F4B266" />
        </linearGradient>
      </defs>
      {compact ? (
        <>
          <path
            className="silk-strand s1"
            d="M2 10 C 8 3, 14 17, 22 10 C 30 3, 36 17, 42 10"
            stroke={`url(#${gradId})`}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            className="silk-strand s2"
            d="M2 10 C 10 16, 16 4, 22 10 C 28 16, 34 4, 42 10"
            stroke={`url(#${gradId})`}
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <path
            className="silk-strand s3"
            d="M2 12 C 16 2, 30 22, 46 12 C 62 2, 76 22, 90 12"
            stroke={`url(#${gradId})`}
            strokeWidth="1.2"
            strokeLinecap="round"
          />
          <path
            className="silk-strand s2"
            d="M2 12 C 14 20, 32 4, 46 12 C 60 20, 78 4, 90 12"
            stroke={`url(#${gradId})`}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            className="silk-strand s1"
            d="M2 12 C 18 3, 28 21, 46 12 C 64 3, 74 21, 90 12"
            stroke={`url(#${gradId})`}
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

type InteractiveBookVisualProps = {
  playing?: boolean;
  compact?: boolean;
  active?: boolean;
  flipped?: boolean;
  langPulse?: boolean;
  language?: string;
  onClick?: () => void;
  ariaLabel?: string;
};

export function InteractiveBookVisual({
  playing = false,
  compact = false,
  active = false,
  flipped = false,
  langPulse = false,
  language = "hi",
  onClick,
  ariaLabel,
}: InteractiveBookVisualProps) {
  const isPulsing = playing || active;
  const langId = parseOutputLanguage(language);
  const glyph = SCRIPT_GLYPHS[langId] ?? "अ";
  const nextGlyph = SCRIPT_GLYPHS[langId === "hi" ? "ta" : langId === "ta" ? "bn" : "hi"] ?? "अ";

  if (compact) {
    const miniInner = (
      <>
        <BookSpineIcon size={15} className="book-mini-icon" />
        <span className="book-mini-glyph" lang={htmlLangFor(langId)}>
          {glyph}
        </span>
        <AudioSilkRibbon compact playing={isPulsing} />
      </>
    );

    if (onClick) {
      return (
        <button
          type="button"
          className={isPulsing ? "book-mini is-interactive is-playing" : "book-mini is-interactive"}
          onClick={onClick}
          aria-label={ariaLabel}
        >
          {miniInner}
        </button>
      );
    }

    return (
      <span
        className={isPulsing ? "book-mini is-playing" : "book-mini"}
        aria-hidden="true"
      >
        {miniInner}
      </span>
    );
  }

  const wrapClass = [
    "book3d-wrap",
    isPulsing ? "is-playing" : "",
    langPulse ? "is-lang-pulse" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const scene = (
    <span className={wrapClass} aria-hidden="true">
      <svg className="book3d-ribbon" viewBox="0 0 220 42" fill="none">
        <defs>
          <linearGradient id="hero-silk-grad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#DFB05A" stopOpacity="0.08" />
            <stop offset="28%" stopColor="#DFB05A" />
            <stop offset="56%" stopColor="#C8923A" />
            <stop offset="84%" stopColor="#9E6E22" />
            <stop offset="100%" stopColor="#9E6E22" stopOpacity="0.06" />
          </linearGradient>
        </defs>
        <path
          className="silk-strand s3"
          d="M4 22 C 36 4, 72 38, 110 21 C 148 4, 184 38, 216 20"
          stroke="url(#hero-silk-grad)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        <path
          className="silk-strand s2"
          d="M4 22 C 42 38, 76 6, 110 21 C 144 36, 178 4, 216 22"
          stroke="url(#hero-silk-grad)"
          strokeWidth="2"
          strokeLinecap="round"
        />
        <path
          className="silk-strand s1"
          d="M4 22 C 38 8, 74 34, 110 21 C 146 8, 182 34, 216 20"
          stroke="url(#hero-silk-grad)"
          strokeWidth="2.6"
          strokeLinecap="round"
        />
      </svg>

      <span className={flipped ? "book3d is-flipped" : "book3d"}>
        <span className="book3d-cover" />
        <span className="book3d-page-left">
          <span className="book3d-glyph" lang={htmlLangFor(langId)}>
            {glyph}
          </span>
          <span className="book3d-lines">
            <span />
            <span />
            <span className="is-short" />
          </span>
          <span className="book3d-ribbon-mark" />
        </span>
        <span className="book3d-page-right-base">
          <span className="book3d-glyph is-muted" lang={htmlLangFor(langId === "hi" ? "ta" : langId === "ta" ? "bn" : "hi")}>
            {nextGlyph}
          </span>
          <span className="book3d-lines">
            <span />
            <span />
            <span className="is-short" />
          </span>
        </span>
        <span className="book3d-leaf">
          <span className="book3d-leaf-front">
            <span className="book3d-lines is-top">
              <span className="is-accent" />
              <span />
              <span />
              <span className="is-short" />
            </span>
            <span className="book3d-leaf-dot" />
          </span>
          <span className="book3d-leaf-back">
            <span className="book3d-lines is-top">
              <span />
              <span className="is-short" />
              <span />
            </span>
            <span className="book3d-leaf-spark" />
          </span>
        </span>
        <span className="book3d-spine-crease" />
        <span className="book3d-cast-shadow" />
      </span>
    </span>
  );

  if (onClick) {
    return (
      <button
        type="button"
        className={isPulsing || flipped ? "book-visual is-hero is-playing" : "book-visual is-hero"}
        onClick={onClick}
        aria-label={ariaLabel}
        aria-pressed={flipped || active}
      >
        {scene}
      </button>
    );
  }

  return (
    <span className="book-visual is-hero" aria-hidden="true">
      {scene}
    </span>
  );
}
