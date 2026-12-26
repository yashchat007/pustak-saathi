"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PauseIcon, PlayIcon, SpinnerIcon } from "@/components/Icons";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import type { TtsResponse } from "@/lib/contracts";
import { userFacingError } from "@/lib/flow-copy";
import { readerCopy } from "@/lib/reader-copy";

const SPEEDS = [0.85, 1, 1.25, 1.5] as const;
const WAVE_BARS = [0.36, 0.72, 0.54, 0.94, 0.62, 1.0, 0.48, 0.86, 0.66, 0.92, 0.5, 0.74];

type BottomAudioDeckProps = {
  fileHash: string;
  pageKey: string;
  pageText: string;
  chapterTitle: string;
  pageLabel: string;
  language: string;
  demoMode?: boolean;
  playbackRate?: number;
  onChangePlaybackRate?: (rate: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onPlaybackProgress?: (ratio: number, playing: boolean) => void;
  onListened?: () => void;
};

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function BottomAudioDeck({
  fileHash,
  pageKey,
  pageText,
  chapterTitle,
  pageLabel,
  language,
  demoMode = false,
  playbackRate,
  onChangePlaybackRate,
  onPlayingChange,
  onPlaybackProgress,
  onListened,
}: BottomAudioDeckProps) {
  const copy = readerCopy(language);
  const [audioData, setAudioData] = useState<TtsResponse | null>(null);
  const [audioPageKey, setAudioPageKey] = useState<string>("");
  const [part, setPart] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [demoProgress, setDemoProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const speed = playbackRate ?? SPEEDS[speedIdx];

  const activeAudio = audioPageKey === pageKey ? audioData : null;
  const activeSrc = useMemo(() => {
    if (!activeAudio || activeAudio.parts < 1) {
      return "";
    }
    const safePart = Math.min(part, activeAudio.parts - 1);
    return `/api/audio?hash=${encodeURIComponent(activeAudio.hash)}&part=${safePart}`;
  }, [activeAudio, part]);

  const ratio = demoMode
    ? demoProgress
    : duration > 0 && activeAudio
      ? Math.min(1, Math.max(0, (part + currentTime / duration) / Math.max(1, activeAudio.parts)))
      : 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // Cleanly stop audio when switching page/chapter/language/book (zero auto-prefetch).
  useEffect(() => {
    abortRef.current?.abort();
    const el = audioRef.current;
    if (el) {
      el.pause();
      el.currentTime = 0;
    }
    const frame = window.requestAnimationFrame(() => {
      if (!mountedRef.current) {
        return;
      }
      setPlaying(false);
      setPart(0);
      setCurrentTime(0);
      setDuration(0);
      setDemoProgress(0);
      setError("");
      setLoading(false);
      onPlayingChange?.(false);
      onPlaybackProgress?.(0, false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pageKey, language, onPlayingChange, onPlaybackProgress]);

  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.playbackRate = speed;
    }
  }, [speed, activeSrc]);

  // Simulated gentle narration sweep exclusively for the zero-credit Guided Demo.
  useEffect(() => {
    if (!demoMode || !playing) {
      return;
    }
    const timer = window.setInterval(() => {
      setDemoProgress((prev) => {
        const next = prev + 0.045 * speed;
        if (next >= 1) {
          onPlaybackProgress?.(1, false);
          onPlayingChange?.(false);
          setPlaying(false);
          return 0;
        }
        onPlaybackProgress?.(next, true);
        return next;
      });
    }, 320);
    return () => window.clearInterval(timer);
  }, [demoMode, playing, speed, onPlaybackProgress, onPlayingChange]);

  const synthesizeAndPlay = useCallback(async () => {
    const cleanText = pageText.trim();
    if (!cleanText || loading) {
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError("");
    try {
      const response = await clientFetch(
        "/api/tts",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            text: cleanText,
            fileHash,
            purpose: "answer",
            language,
          }),
        },
      );
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      if (!response.ok) {
        const fallback = copy.audioError;
        let message = fallback;
        try {
          const data = (await response.json()) as { error?: string };
          message = userFacingError(data.error ?? fallback, language, fallback);
        } catch {
          message = fallback;
        }
        throw new Error(message);
      }
      const data = (await response.json()) as TtsResponse;
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      setAudioData(data);
      setAudioPageKey(pageKey);
      setPart(0);
      setCurrentTime(0);
      setDuration(0);
      onListened?.();
      window.setTimeout(() => {
        const el = audioRef.current;
        if (!el) {
          return;
        }
        el.playbackRate = speed;
        el.play().catch(() => {
          setPlaying(false);
          onPlayingChange?.(false);
        });
      }, 60);
    } catch (caught) {
      if (!mountedRef.current || controller.signal.aborted) {
        return;
      }
      const msg = isTimeoutError(caught)
        ? copy.audioError
        : caught instanceof Error
          ? caught.message
          : copy.audioError;
      setError(msg);
      setPlaying(false);
      onPlayingChange?.(false);
    } finally {
      if (mountedRef.current && abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, [pageText, loading, fileHash, language, copy.audioError, pageKey, onListened, speed, onPlayingChange]);

  const onTogglePlay = () => {
    if (demoMode) {
      setPlaying((prev) => {
        const next = !prev;
        onPlayingChange?.(next);
        if (next) {
          onListened?.();
        }
        return next;
      });
      return;
    }

    const el = audioRef.current;
    if (activeAudio && el && activeSrc) {
      if (playing) {
        el.pause();
        setPlaying(false);
        onPlayingChange?.(false);
        onPlaybackProgress?.(ratio, false);
      } else {
        el.playbackRate = speed;
        el.play().catch(() => {
          setError(copy.audioError);
          setPlaying(false);
          onPlayingChange?.(false);
        });
      }
      return;
    }

    void synthesizeAndPlay();
  };

  const onSeek = (event: React.ChangeEvent<HTMLInputElement>) => {
    const nextVal = Number(event.target.value);
    if (demoMode) {
      setDemoProgress(nextVal);
      onPlaybackProgress?.(nextVal, playing);
      return;
    }
    const el = audioRef.current;
    if (!el || !Number.isFinite(duration) || duration <= 0) {
      return;
    }
    const target = nextVal * duration;
    el.currentTime = target;
    setCurrentTime(target);
    const totalRatio = activeAudio
      ? Math.min(1, Math.max(0, (part + nextVal) / Math.max(1, activeAudio.parts)))
      : nextVal;
    onPlaybackProgress?.(totalRatio, playing);
  };

  const cycleSpeed = () => {
    const currentIdx = SPEEDS.indexOf(speed as (typeof SPEEDS)[number]);
    const nextIdx = ((currentIdx >= 0 ? currentIdx : speedIdx) + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    onChangePlaybackRate?.(SPEEDS[nextIdx]);
  };

  return (
    <aside className="audio-deck-wrap" aria-label={copy.readWhileHearing}>
      <div className={playing ? "audio-deck is-playing" : "audio-deck"}>
        <button
          type="button"
          className={playing ? "deck-play-btn is-playing" : "deck-play-btn"}
          onClick={onTogglePlay}
          disabled={loading || !pageText.trim()}
          aria-label={playing ? copy.pauseAudio : copy.listenPage}
        >
          {loading ? (
            <SpinnerIcon size={18} />
          ) : playing ? (
            <PauseIcon size={18} />
          ) : (
            <PlayIcon size={18} />
          )}
        </button>

        <div className="deck-main">
          <div className="deck-top">
            <div className="deck-title-group">
              <strong className="deck-title">{chapterTitle}</strong>
              <span className="deck-sub">
                {loading
                  ? copy.loadingAudio
                  : error
                    ? error
                    : `${pageLabel}${activeAudio && activeAudio.parts > 1 ? ` · ${part + 1}/${activeAudio.parts}` : ""}`}
              </span>
            </div>

            <div className={playing ? "deck-wave is-playing" : "deck-wave"} aria-hidden="true">
              {WAVE_BARS.map((height, idx) => (
                <span
                  key={idx}
                  className="deck-wave-bar"
                  style={
                    {
                      "--bar-h": String(height),
                      animationDelay: `${idx * 0.08}s`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </div>
          </div>

          <div className="deck-scrub-row">
            <span className="deck-clock">{demoMode ? `${Math.round(demoProgress * 100)}%` : formatClock(currentTime)}</span>
            <input
              type="range"
              className="deck-range"
              min={0}
              max={1}
              step={0.01}
              value={demoMode ? demoProgress : duration > 0 ? Math.min(1, currentTime / duration) : 0}
              onChange={onSeek}
              aria-label={copy.readWhileHearing}
              disabled={!demoMode && (!activeAudio || duration <= 0)}
            />
            <span className="deck-clock">{demoMode ? copy.readWhileHearing : formatClock(duration)}</span>
          </div>
        </div>

        {error && !loading ? (
          <button type="button" className="deck-retry-btn" onClick={() => void synthesizeAndPlay()}>
            {copy.audioRetry}
          </button>
        ) : (
          <button
            type="button"
            className="deck-speed-btn"
            onClick={cycleSpeed}
            aria-label={`${copy.speedLabel}: ${speed}x`}
          >
            {speed}x
          </button>
        )}

        {activeSrc ? (
          <audio
            ref={audioRef}
            src={activeSrc}
            preload="metadata"
            onPlay={(event) => {
              event.currentTarget.playbackRate = speed;
              setPlaying(true);
              onPlayingChange?.(true);
            }}
            onPause={() => {
              setPlaying(false);
              onPlayingChange?.(false);
              onPlaybackProgress?.(ratio, false);
            }}
            onLoadedMetadata={(event) => {
              setDuration(event.currentTarget.duration || 0);
              event.currentTarget.playbackRate = speed;
            }}
            onTimeUpdate={(event) => {
              const el = event.currentTarget;
              setCurrentTime(el.currentTime);
              const dur = el.duration || 0;
              if (dur > 0 && activeAudio) {
                const overall = Math.min(
                  1,
                  Math.max(0, (part + el.currentTime / dur) / Math.max(1, activeAudio.parts)),
                );
                onPlaybackProgress?.(overall, !el.paused);
              }
            }}
            onEnded={() => {
              if (activeAudio && part + 1 < activeAudio.parts) {
                setPart((p) => p + 1);
                setCurrentTime(0);
                window.setTimeout(() => {
                  audioRef.current?.play().catch(() => {
                    setPlaying(false);
                    onPlayingChange?.(false);
                  });
                }, 80);
              } else {
                setPlaying(false);
                setCurrentTime(0);
                onPlayingChange?.(false);
                onPlaybackProgress?.(0, false);
              }
            }}
          />
        ) : null}
      </div>
    </aside>
  );
}
