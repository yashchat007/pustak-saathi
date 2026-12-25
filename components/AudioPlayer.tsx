"use client";

import { useEffect, useRef, useState } from "react";
import { nextAudioPart } from "@/lib/audio-parts";

type AudioPlayerProps = {
  hash: string;
  parts: number;
  languageLabel?: string;
};

export function AudioPlayer({ hash, parts, languageLabel = "Hindi" }: AudioPlayerProps) {
  const [part, setPart] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playWhenReadyRef = useRef(false);
  const src = `/api/audio?hash=${encodeURIComponent(hash)}&part=${part}`;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !playWhenReadyRef.current) {
      return;
    }

    const play = () => {
      playWhenReadyRef.current = false;
      void audio.play().catch(() => undefined);
    };

    if (audio.readyState >= 2) {
      play();
      return;
    }

    audio.addEventListener("loadeddata", play, { once: true });
    return () => {
      audio.removeEventListener("loadeddata", play);
    };
  }, [src]);

  return (
    <div className="player">
      <p className="meta">
        {languageLabel} audio, part {part + 1} of {parts}
      </p>
      <audio
        key={src}
        ref={audioRef}
        controls
        preload="metadata"
        src={src}
        aria-label={`${languageLabel} audio, part ${part + 1} of ${parts}`}
        onEnded={() => {
          const next = nextAudioPart(part, parts);
          if (next !== null) {
            playWhenReadyRef.current = true;
            setPart(next);
          }
        }}
      />
    </div>
  );
}
