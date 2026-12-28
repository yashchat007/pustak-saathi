"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PauseIcon, PlayIcon, SpinnerIcon } from "@/components/Icons";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import type { TtsResponse } from "@/lib/contracts";
import { userFacingError } from "@/lib/flow-copy";
import { readerCopy } from "@/lib/reader-copy";
import { chunkText, TTS_CHUNK_CHARS } from "@/lib/text-utils";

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
  const playTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const speed = playbackRate ?? SPEEDS[speedIdx];

  const clearPlayTimer = useCallback(() => {
    if (playTimerRef.current !== null) {
      window.clearTimeout(playTimerRef.current);
      playTimerRef.current = null;
    }
  }, []);

  const activeAudio = audioPageKey === pageKey ? audioData : null;
  const activeSrc = useMemo(() => {
    if (!activeAudio || activeAudio.parts < 1) {
      return "";
    }
    const safePart = Math.min(part, activeAudio.parts - 1);
    return `/api/audio?hash=${encodeURIComponent(activeAudio.hash)}&part=${safePart}`;
  }, [activeAudio, part]);

  const partRanges = useMemo(() => {
    const partCount = Math.max(1, activeAudio?.parts ?? 1);
    const chunks = chunkText(pageText.trim(), TTS_CHUNK_CHARS);
    if (chunks.length === partCount && partCount > 1) {
      const total = chunks.reduce((sum, c) => sum + Math.max(1, c.length), 0) || 1;
      let cursor = 0;
      return chunks.map((c) => {
        const start = cursor / total;
        cursor += Math.max(1, c.length);
        return { start, end: cursor / total };
      });
    }
    return Array.from({ length: partCount }, (_, idx) => ({
      start: idx / partCount,
      end: (idx + 1) / partCount,
    }));
  }, [activeAudio?.parts, pageText]);

  const computeOverallRatio = useCallback(
    (partIdx: number, partFrac: number) => {
      const clampedFrac = Math.min(1, Math.max(0, partFrac));
      const span = partRanges[partIdx] ?? { start: 0, end: 1 };
      return Math.min(1, Math.max(0, span.start + clampedFrac * (span.end - span.start)));
    },
    [partRanges],
  );

  const ratio = demoMode
    ? demoProgress
    : duration > 0 && activeAudio
      ? computeOverallRatio(part, currentTime / duration)
      : 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearPlayTimer();
      abortRef.current?.abort();
    };
  }, [clearPlayTimer]);

  // Cleanly stop audio when switching page/chapter/language/book (zero auto-prefetch).
  useEffect(() => {
    clearPlayTimer();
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
    return () => {
      clearPlayTimer();
      window.cancelAnimationFrame(frame);
    };
  }, [pageKey, language, onPlayingChange, onPlaybackProgress, clearPlayTimer]);

  useEffect(() => {
    const el = audioRef.current;
    if (el) {
      el.playbackRate = speed;
    }
  }, [speed, activeSrc]);

  // Smooth real-time progress tracking via rAF (~20Hz) so sentence highlights stay in tight sync with speech.
  useEffect(() => {
    if (demoMode || !playing || !activeAudio) {
      return;
    }
    let rafId = 0;
    let lastEmit = 0;
    const tick = (now: number) => {
      const el = audioRef.current;
      if (el && !el.paused && Number.isFinite(el.duration) && el.duration > 0) {
        if (now - lastEmit >= 50) {
          lastEmit = now;
          const overall = computeOverallRatio(part, el.currentTime / el.duration);
          onPlaybackProgress?.(overall, true);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [demoMode, playing, activeAudio, part, computeOverallRatio, onPlaybackProgress]);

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
      clearPlayTimer();
      playTimerRef.current = window.setTimeout(() => {
        playTimerRef.current = null;
        if (!mountedRef.current || controller.signal.aborted) {
          return;
        }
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
  }, [pageText, loading, fileHash, language, copy.audioError, pageKey, onListened, speed, onPlayingChange, clearPlayTimer]);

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
    const totalRatio = activeAudio ? computeOverallRatio(part, nextVal) : nextVal;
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
                const overall = computeOverallRatio(part, el.currentTime / dur);
                onPlaybackProgress?.(overall, !el.paused);
              }
            }}
            onEnded={() => {
              if (activeAudio && part + 1 < activeAudio.parts) {
                setPart((p) => p + 1);
                setCurrentTime(0);
                clearPlayTimer();
                const currentController = abortRef.current;
                playTimerRef.current = window.setTimeout(() => {
                  playTimerRef.current = null;
                  if (!mountedRef.current || currentController?.signal.aborted) {
                    return;
                  }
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
