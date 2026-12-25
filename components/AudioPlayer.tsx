"use client";

import { useEffect, useRef, useState } from "react";
import { nextAudioPart } from "@/lib/audio-parts";
import { audioPartLabel, flowCopy } from "@/lib/flow-copy";
import { uiCopy } from "@/lib/ui-copy";

type AudioPlayerProps = {
  hash: string;
  parts: number;
  language?: string;
  languageLabel?: string;
};

export function AudioPlayer({ hash, parts, language = "hi", languageLabel }: AudioPlayerProps) {
  const [part, setPart] = useState(0);
  const [failed, setFailed] = useState(false);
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
        {languageLabel ?? audioPartLabel(language, part + 1, parts)}
      </p>
      <audio
        key={src}
        ref={audioRef}
        controls
        preload="metadata"
        src={src}
        aria-label={languageLabel ?? audioPartLabel(language, part + 1, parts)}
        onEnded={() => {
          const next = nextAudioPart(part, parts);
          if (next !== null) {
            playWhenReadyRef.current = true;
            setPart(next);
          }
        }}
        onError={() => setFailed(true)}
        onLoadedData={() => setFailed(false)}
      />
      {failed ? (
        <p className="status error">
          {flowCopy(language).couldNotPlayAudio}{" "}
          <button
            className="button secondary"
            type="button"
            onClick={() => {
              setFailed(false);
              const audio = audioRef.current;
              if (audio) {
                audio.load();
                void audio.play().catch(() => setFailed(true));
              }
            }}
          >
            {uiCopy(language).retryAudio}
          </button>
        </p>
      ) : null}
    </div>
  );
}
