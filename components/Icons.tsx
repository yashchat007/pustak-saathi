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
      <rect width="32" height="32" rx="9" fill="#0A0A0C" />
      <path
        d="M8 11.2C10.8 10 13.6 10.3 16 12.1C18.4 10.3 21.2 10 24 11.2V21.8C21.2 20.6 18.4 20.9 16 22.7C13.6 20.9 10.8 20.6 8 21.8V11.2Z"
        stroke="#FFFFFF"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path d="M16 12.1V22.7" stroke="#FFFFFF" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="22.8" cy="8.4" r="2.6" fill="#EA580C" />
    </svg>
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
