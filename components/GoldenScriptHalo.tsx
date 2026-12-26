"use client";

import { htmlLangFor } from "@/components/Icons";
import { parseOutputLanguage, type OutputLanguageId } from "@/lib/languages";

const SCRIPT_HALO_GLYPHS: Record<OutputLanguageId, readonly string[]> = {
  hi: ["अ", "आ", "इ", "उ", "क", "ख", "ग", "च", "त", "न", "प", "म", "र", "स"],
  bn: ["অ", "আ", "ই", "উ", "ক", "খ", "গ", "চ", "ত", "ন", "প", "ম", "র", "স"],
  ta: ["அ", "ஆ", "இ", "உ", "க", "ச", "த", "ந", "ப", "ம", "ய", "ர", "ல", "வ"],
  te: ["అ", "ఆ", "ఇ", "ఉ", "క", "గ", "చ", "త", "న", "ప", "మ", "య", "ర", "స"],
  gu: ["અ", "આ", "ઇ", "ઉ", "ક", "ખ", "ગ", "ચ", "ત", "ન", "પ", "મ", "ર", "સ"],
  kn: ["ಅ", "ಆ", "ಇ", "ಉ", "ಕ", "ಗ", "ಚ", "ತ", "ನ", "ಪ", "ಮ", "ಯ", "ರ", "ಸ"],
  ml: ["അ", "ആ", "ഇ", "ഉ", "ക", "ഗ", "ച", "ത", "ന", "പ", "മ", "യ", "ര", "സ"],
  mr: ["अ", "आ", "ई", "उ", "क", "ग", "च", "त", "द", "न", "प", "म", "र", "ळ"],
  pa: ["ਅ", "ਆ", "ਇ", "ਉ", "ਕ", "ਖ", "ਗ", "ਚ", "ਤ", "ਨ", "ਪ", "ਮ", "ਰ", "ਸ"],
  od: ["ଅ", "ଆ", "ଇ", "ଉ", "କ", "ଖ", "ଗ", "ଚ", "ତ", "ନ", "ପ", "ମ", "ର", "ସ"],
};

export function GoldenScriptHalo({ language }: { language: string }) {
  const id = parseOutputLanguage(language);
  const glyphs = SCRIPT_HALO_GLYPHS[id];
  const radius = 122;
  const center = 140;

  return (
    <div className="golden-halo" aria-hidden="true">
      <svg
        key={id}
        className="golden-halo-svg"
        viewBox="0 0 280 280"
        width="280"
        height="280"
        lang={htmlLangFor(id)}
      >
        <defs>
          <linearGradient id={`goldSheen-${id}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#DFB05A" />
            <stop offset="50%" stopColor="#C8923A" />
            <stop offset="100%" stopColor="#9E6E22" />
          </linearGradient>
          <filter id={`goldGlow-${id}`} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="1.4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={`url(#goldSheen-${id})`}
          strokeOpacity="0.24"
          strokeWidth="0.9"
          strokeDasharray="2 8"
        />
        <g className="golden-halo-ring" filter={`url(#goldGlow-${id})`}>
          {glyphs.map((glyph, idx) => {
            const angle = (idx / glyphs.length) * Math.PI * 2 - Math.PI / 2;
            const x = center + radius * Math.cos(angle);
            const y = center + radius * Math.sin(angle);
            const deg = (angle * 180) / Math.PI + 90;
            return (
              <text
                key={`${id}-${idx}`}
                x={x.toFixed(2)}
                y={y.toFixed(2)}
                textAnchor="middle"
                dominantBaseline="central"
                transform={`rotate(${deg.toFixed(1)}, ${x.toFixed(2)}, ${y.toFixed(2)})`}
                fill={`url(#goldSheen-${id})`}
                className="golden-halo-glyph"
                style={{ animationDelay: `${(idx * 0.34).toFixed(2)}s` }}
              >
                {glyph}
              </text>
            );
          })}
        </g>
      </svg>
    </div>
  );
}
