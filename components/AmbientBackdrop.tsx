"use client";

import { useEffect, useRef } from "react";

type FloatingGlyph = {
  char: string;
  lang: string;
  left: string;
  top: string;
  size: string;
  duration: string;
  delay: string;
  depth: number;
};

const GLYPHS: FloatingGlyph[] = [
  { char: "अ", lang: "hi", left: "6%", top: "14%", size: "6.4rem", duration: "26s", delay: "-2s", depth: 1.2 },
  { char: "ক", lang: "bn", left: "86%", top: "18%", size: "5.2rem", duration: "31s", delay: "-7s", depth: 0.9 },
  { char: "அ", lang: "ta", left: "14%", top: "68%", size: "5.8rem", duration: "29s", delay: "-11s", depth: 1.4 },
  { char: "అ", lang: "te", left: "81%", top: "64%", size: "5.4rem", duration: "34s", delay: "-5s", depth: 1.0 },
  { char: "અ", lang: "gu", left: "48%", top: "8%", size: "4.6rem", duration: "36s", delay: "-14s", depth: 0.7 },
  { char: "ಅ", lang: "kn", left: "92%", top: "40%", size: "4.4rem", duration: "28s", delay: "-9s", depth: 1.1 },
  { char: "അ", lang: "ml", left: "4%", top: "44%", size: "4.8rem", duration: "33s", delay: "-17s", depth: 0.8 },
  { char: "ਮ", lang: "pa", left: "71%", top: "82%", size: "4.6rem", duration: "30s", delay: "-4s", depth: 1.2 },
  { char: "ଅ", lang: "or", left: "28%", top: "86%", size: "4.4rem", duration: "35s", delay: "-12s", depth: 0.85 },
  { char: "A", lang: "en", left: "34%", top: "16%", size: "3.9rem", duration: "32s", delay: "-6s", depth: 0.6 },
  { char: "पु", lang: "hi", left: "66%", top: "24%", size: "4.2rem", duration: "27s", delay: "-15s", depth: 0.95 },
  { char: "Q", lang: "en", left: "58%", top: "74%", size: "3.8rem", duration: "37s", delay: "-8s", depth: 0.65 },
];

export function AmbientBackdrop({ subtle = false }: { subtle?: boolean }) {
  const layerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = layerRef.current;
    if (!el || subtle) {
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      return;
    }
    let raf = 0;
    let targetX = 0;
    let targetY = 0;
    let currentX = 0;
    let currentY = 0;

    const animate = () => {
      currentX += (targetX - currentX) * 0.08;
      currentY += (targetY - currentY) * 0.08;
      el.style.setProperty("--px", `${currentX.toFixed(2)}px`);
      el.style.setProperty("--py", `${currentY.toFixed(2)}px`);
      if (Math.abs(targetX - currentX) > 0.05 || Math.abs(targetY - currentY) > 0.05) {
        raf = window.requestAnimationFrame(animate);
      } else {
        raf = 0;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      targetX = (event.clientX / w - 0.5) * 28;
      targetY = (event.clientY / h - 0.5) * 22;
      if (!raf) {
        raf = window.requestAnimationFrame(animate);
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      if (raf) {
        window.cancelAnimationFrame(raf);
      }
    };
  }, [subtle]);

  return (
    <div
      ref={layerRef}
      className={subtle ? "ambient-backdrop is-subtle" : "ambient-backdrop"}
      aria-hidden="true"
    >
      <div className="ambient-wash ambient-wash-sage" />
      <div className="ambient-wash ambient-wash-oat" />
      {!subtle ? (
        <div className="ambient-glyphs">
          {GLYPHS.map((glyph, index) => (
            <span
              key={`${glyph.char}-${index}`}
              className="ambient-glyph"
              lang={glyph.lang}
              style={
                {
                  left: glyph.left,
                  top: glyph.top,
                  fontSize: glyph.size,
                  animationDuration: glyph.duration,
                  animationDelay: glyph.delay,
                  "--depth": String(glyph.depth),
                } as React.CSSProperties
              }
            >
              {glyph.char}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
