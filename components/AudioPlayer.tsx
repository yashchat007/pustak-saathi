"use client";

import { useEffect, useRef, useState } from "react";
import { AudioSilkRibbon, HeadphonesIcon, PauseIcon, PlayIcon, RefreshIcon } from "@/components/Icons";
import { nextAudioPart } from "@/lib/audio-parts";
import { audioPartLabel, flowCopy } from "@/lib/flow-copy";
import { uiCopy } from "@/lib/ui-copy";

type AudioPlayerProps = {
  hash: string;
  parts: number;
  language?: string;
  languageLabel?: string;
  playbackRate?: number;
  onChangePlaybackRate?: (rate: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onPlaybackProgress?: (state: {
    playing: boolean;
    part: number;
    parts: number;
    currentTime: number;
    duration: number;
  }) => void;
};

const PLAYBACK_RATES = [0.85, 1, 1.25, 1.5] as const;

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const whole = Math.floor(seconds);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function AudioPlayer({
  hash,
  parts,
  language = "hi",
  languageLabel,
  playbackRate,
  onChangePlaybackRate,
  onPlayingChange,
  onPlaybackProgress,
}: AudioPlayerProps) {
  const [part, setPart] = useState(0);
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rateIndex, setRateIndex] = useState(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playWhenReadyRef = useRef(false);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const onPlaybackProgressRef = useRef(onPlaybackProgress);
  const src = `/api/audio?hash=${encodeURIComponent(hash)}&part=${part}`;
  const label = languageLabel ?? audioPartLabel(language, part + 1, parts);
  const rate = playbackRate ?? PLAYBACK_RATES[rateIndex] ?? 1;
  const progress = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  useEffect(() => {
    onPlayingChangeRef.current = onPlayingChange;
  }, [onPlayingChange]);

  useEffect(() => {
    onPlaybackProgressRef.current = onPlaybackProgress;
  }, [onPlaybackProgress]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      audio?.pause();
      onPlayingChangeRef.current?.(false);
      onPlaybackProgressRef.current?.({
        playing: false,
        part: 0,
        parts,
        currentTime: 0,
        duration: 0,
      });
    };
  }, [hash, parts]);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = rate;
    }
  }, [rate, src]);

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

  function togglePlay() {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }
    if (audio.paused) {
      const atEnd = audio.ended || (duration > 0 && currentTime >= duration - 0.15);
      if (atEnd && parts > 1 && part > 0) {
        playWhenReadyRef.current = true;
        setCurrentTime(0);
        setDuration(0);
        setFailed(false);
        setPart(0);
        return;
      }
      if (atEnd) {
        audio.currentTime = 0;
        setCurrentTime(0);
      }
      if (failed) {
        setFailed(false);
        audio.load();
      }
      void audio.play().catch(() => setFailed(true));
    } else {
      audio.pause();
    }
  }

  function switchPart(nextPart: number) {
    if (nextPart === part) {
      return;
    }
    playWhenReadyRef.current = playing;
    setCurrentTime(0);
    setDuration(0);
    setFailed(false);
    setPart(nextPart);
  }

  function cycleRate() {
    const currentIdx = PLAYBACK_RATES.indexOf(rate as (typeof PLAYBACK_RATES)[number]);
    const nextIdx = ((currentIdx >= 0 ? currentIdx : rateIndex) + 1) % PLAYBACK_RATES.length;
    setRateIndex(nextIdx);
    onChangePlaybackRate?.(PLAYBACK_RATES[nextIdx]);
  }

  function handleDeckSpotlight(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
    event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
  }

  return (
    <div
      className={playing ? "player audio-deck is-playing" : "player audio-deck"}
      onPointerMove={handleDeckSpotlight}
    >
      <div className="deck-head">
        <div className="deck-title">
          <HeadphonesIcon size={15} className="deck-head-icon" />
          <p className="deck-label">{label}</p>
        </div>
        <div className="deck-head-right">
          <div className="deck-eq" aria-hidden="true">
            {Array.from({ length: 12 }, (_, idx) => (
              <span key={idx} style={{ animationDelay: `${(idx * 75) % 620}ms` }} />
            ))}
          </div>
          <AudioSilkRibbon playing={playing} />
          <button
            className="deck-rate-btn"
            type="button"
            onClick={cycleRate}
            aria-label={`${rate}x`}
          >
            {rate}x
          </button>
        </div>
      </div>

      <audio
        className="sr-audio"
        key={src}
        ref={audioRef}
        preload="metadata"
        src={src}
        aria-label={label}
        onPlay={(event) => {
          event.currentTarget.playbackRate = rate;
          setPlaying(true);
          onPlayingChangeRef.current?.(true);
          onPlaybackProgressRef.current?.({
            playing: true,
            part,
            parts,
            currentTime: audioRef.current?.currentTime ?? currentTime,
            duration: audioRef.current?.duration || duration,
          });
        }}
        onPause={() => {
          setPlaying(false);
          onPlayingChangeRef.current?.(false);
          onPlaybackProgressRef.current?.({
            playing: false,
            part,
            parts,
            currentTime: audioRef.current?.currentTime ?? currentTime,
            duration: audioRef.current?.duration || duration,
          });
        }}
        onTimeUpdate={(event) => {
          const nextTime = event.currentTarget.currentTime;
          const nextDuration = event.currentTarget.duration || 0;
          setCurrentTime(nextTime);
          onPlaybackProgressRef.current?.({
            playing: !event.currentTarget.paused,
            part,
            parts,
            currentTime: nextTime,
            duration: nextDuration,
          });
        }}
        onLoadedMetadata={(event) => {
          event.currentTarget.playbackRate = rate;
          const nextDuration = event.currentTarget.duration || 0;
          setDuration(nextDuration);
          onPlaybackProgressRef.current?.({
            playing: !event.currentTarget.paused,
            part,
            parts,
            currentTime: event.currentTarget.currentTime,
            duration: nextDuration,
          });
        }}
        onEnded={() => {
          const next = nextAudioPart(part, parts);
          if (next !== null) {
            playWhenReadyRef.current = true;
            setCurrentTime(0);
            setDuration(0);
            setPart(next);
          } else {
            setPlaying(false);
            onPlayingChangeRef.current?.(false);
            onPlaybackProgressRef.current?.({
              playing: false,
              part,
              parts,
              currentTime: duration,
              duration,
            });
          }
        }}
        onError={() => {
          setPlaying(false);
          onPlayingChangeRef.current?.(false);
          setFailed(true);
        }}
        onLoadedData={(event) => {
          setFailed(false);
          setDuration(event.currentTarget.duration || 0);
        }}
      />

      <div className="deck-controls">
        <button
          className="deck-play-btn"
          type="button"
          onClick={togglePlay}
          aria-label={playing ? uiCopy(language).stop : uiCopy(language).listen}
        >
          {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
        </button>

        <div className="deck-track-wrap">
          <input
            className="deck-scrubber"
            type="range"
            min={0}
            max={duration > 0 ? duration : 1}
            step={0.1}
            value={Math.min(currentTime, duration > 0 ? duration : 0)}
            disabled={duration <= 0}
            aria-label={label}
            style={{ "--progress": `${progress}%` } as React.CSSProperties}
            onChange={(event) => {
              const nextTime = Number(event.target.value);
              const audio = audioRef.current;
              if (audio && Number.isFinite(nextTime)) {
                audio.currentTime = nextTime;
                setCurrentTime(nextTime);
                onPlaybackProgressRef.current?.({
                  playing,
                  part,
                  parts,
                  currentTime: nextTime,
                  duration,
                });
              }
            }}
          />
          <div className="deck-times">
            <span>{formatTime(currentTime)}</span>
            <span>{formatTime(duration)}</span>
          </div>
        </div>
      </div>

      {parts > 1 ? (
        <div className="deck-parts">
          {Array.from({ length: parts }, (_, idx) => (
            <button
              key={idx}
              type="button"
              className={idx === part ? "deck-part-pill is-active" : "deck-part-pill"}
              aria-pressed={idx === part}
              onClick={() => switchPart(idx)}
            >
              {idx + 1}
            </button>
          ))}
        </div>
      ) : null}

      {failed ? (
        <div className="status error deck-error">
          <span>{flowCopy(language).couldNotPlayAudio}</span>
          <button
            className="button secondary btn-sm"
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
            <RefreshIcon size={14} />
            <span>{uiCopy(language).retryAudio}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
