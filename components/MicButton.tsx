"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { MicIcon, SpinnerIcon, StopIcon } from "@/components/Icons";
import { clientFetch, isTimeoutError } from "@/lib/client-http";
import type { TranscribeResponse } from "@/lib/contracts";
import { micStartErrorMessage } from "@/lib/mic-errors";
import { userFacingError } from "@/lib/flow-copy";
import { bilingual, uiCopy } from "@/lib/ui-copy";
import { micLevelFromTimeDomain, smoothMicLevel } from "@/lib/mic-level";

export type MicButtonHandle = {
  stop: () => Promise<string | null>;
  isRecording: () => boolean;
};

type MicButtonProps = {
  disabled?: boolean;
  stopSignal?: number;
  engine?: "saaras" | "dictate";
  language?: string;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
  onRecordingChange?: (recording: boolean) => void;
};

const MIME_CHOICES = [
  { mimeType: "audio/webm", filename: "answer.webm" },
  { mimeType: "audio/mp4", filename: "answer.mp4" },
  { mimeType: "audio/ogg", filename: "answer.ogg" },
  { mimeType: "audio/aac", filename: "answer.mp4" },
];

const BAR_WEIGHTS = [0.45, 0.85, 1, 0.78, 0.5];

function pickMimeType(): { mimeType: string; filename: string } {
  if (typeof MediaRecorder !== "undefined") {
    const supported = MIME_CHOICES.find((choice) => MediaRecorder.isTypeSupported(choice.mimeType));
    if (supported) {
      return supported;
    }
  }
  return { mimeType: "audio/mp4", filename: "answer.mp4" };
}

function filenameForBlob(type: string, fallback: string): string {
  const mime = type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) {
    return "answer.mp4";
  }
  if (mime.includes("ogg") || mime.includes("opus")) {
    return "answer.ogg";
  }
  if (mime.includes("webm")) {
    return "answer.webm";
  }
  return fallback;
}

async function readError(response: Response, fallback: string, language = "hi"): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return userFacingError(data.error ?? fallback, language, fallback);
  } catch {
    return fallback;
  }
}

export const MicButton = forwardRef<MicButtonHandle, MicButtonProps>(function MicButton(
  { disabled, stopSignal = 0, engine = "saaras", language = "hi", onTranscript, onError, onRecordingChange },
  ref,
) {
  const copy = uiCopy(language);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const levelRef = useRef(0);
  const stoppingRef = useRef(false);
  const recordingRef = useRef(false);
  const inflightStopRef = useRef<Promise<string | null> | null>(null);
  const handledStopRef = useRef(stopSignal);
  const onTranscriptRef = useRef(onTranscript);
  const onErrorRef = useRef(onError);
  const onRecordingChangeRef = useRef(onRecordingChange);
  const engineRef = useRef(engine);
  const languageRef = useRef(language);

  onTranscriptRef.current = onTranscript;
  onErrorRef.current = onError;
  onRecordingChangeRef.current = onRecordingChange;
  engineRef.current = engine;
  languageRef.current = language;

  function setRecordingState(next: boolean) {
    recordingRef.current = next;
    setRecording(next);
    onRecordingChangeRef.current?.(next);
  }

  function stopMeter() {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    analyserRef.current = null;
    const context = audioContextRef.current;
    audioContextRef.current = null;
    if (context) {
      void context.close();
    }
    levelRef.current = 0;
    setLevel(0);
  }

  function startMeter(stream: MediaStream) {
    stopMeter();
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    source.connect(analyser);
    audioContextRef.current = context;
    analyserRef.current = analyser;
    const samples = new Uint8Array(analyser.fftSize);

    const tick = () => {
      const current = analyserRef.current;
      if (!current) {
        return;
      }
      current.getByteTimeDomainData(samples);
      levelRef.current = smoothMicLevel(levelRef.current, micLevelFromTimeDomain(samples));
      setLevel(levelRef.current);
      rafRef.current = window.requestAnimationFrame(tick);
    };

    void context.resume();
    rafRef.current = window.requestAnimationFrame(tick);
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
      }
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      stopMeter();
    };
  }, []);

  const stopAndSend = useCallback(async (): Promise<string | null> => {
    if (inflightStopRef.current) {
      return inflightStopRef.current;
    }
    const recorder = recorderRef.current;
    if (!recorder || stoppingRef.current || recorder.state === "inactive") {
      return null;
    }
    stoppingRef.current = true;
    const run = (async (): Promise<string | null> => {
      setRecordingState(false);
      stopMeter();
      setBusy(true);
      const blob = await new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          const type = recorder.mimeType || pickMimeType().mimeType;
          resolve(new Blob(chunksRef.current, { type }));
        };
        if (recorder.state !== "inactive") {
          recorder.stop();
        } else {
          const type = recorder.mimeType || pickMimeType().mimeType;
          resolve(new Blob(chunksRef.current, { type }));
        }
      });
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;

      try {
        const picked = pickMimeType();
        const filename = filenameForBlob(blob.type, picked.filename);
        const form = new FormData();
        form.append("file", blob, filename);
        form.append("engine", engineRef.current);
        form.append("language", languageRef.current);
        const response = await clientFetch("/api/transcribe", { method: "POST", body: form });
        const liveCopy = uiCopy(languageRef.current);
        if (!response.ok) {
          throw new Error(
            await readError(
              response,
              bilingual(liveCopy.couldNotSendRecording, "Could not send the recording."),
              languageRef.current,
            ),
          );
        }
        const data = (await response.json()) as TranscribeResponse;
        onTranscriptRef.current(data.transcript);
        return data.transcript;
      } catch (error) {
        const liveCopy = uiCopy(languageRef.current);
        onErrorRef.current(
          isTimeoutError(error)
            ? liveCopy.requestTimeout
            : error instanceof Error
              ? error.message
              : bilingual(liveCopy.couldNotTranscribe, "Could not transcribe."),
        );
        return null;
      } finally {
        stoppingRef.current = false;
        inflightStopRef.current = null;
        setBusy(false);
      }
    })();
    inflightStopRef.current = run;
    return run;
  }, []);

  const stopAndSendRef = useRef(stopAndSend);
  stopAndSendRef.current = stopAndSend;

  useImperativeHandle(
    ref,
    () => ({
      stop: () => stopAndSendRef.current(),
      isRecording: () => recordingRef.current,
    }),
    [],
  );

  useEffect(() => {
    if (stopSignal === handledStopRef.current) {
      return;
    }
    handledStopRef.current = stopSignal;
    if (!recordingRef.current) {
      return;
    }
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }
    void stopAndSendRef.current();
  }, [stopSignal]);

  async function onClick() {
    if (disabled || busy) {
      return;
    }
    if (recording) {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
      }
      await stopAndSend();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const picked = pickMimeType();
      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, { mimeType: picked.mimeType });
      } catch {
        recorder = new MediaRecorder(stream);
      }
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      streamRef.current = stream;
      recorderRef.current = recorder;
      recorder.start();
      startMeter(stream);
      setRecordingState(true);
      timerRef.current = window.setTimeout(() => {
        void stopAndSend();
      }, 30_000);
    } catch (error) {
      stopMeter();
      onError(micStartErrorMessage(error, language));
    }
  }

  return (
    <div className={recording ? "mic-control is-recording" : "mic-control"}>
      <button
        className={`mic-btn${recording ? " is-recording" : ""}${busy ? " is-busy" : ""}`}
        type="button"
        disabled={disabled || busy}
        aria-label={
          busy
            ? uiCopy(language).transcribing
            : recording
              ? uiCopy(language).stop
              : uiCopy(language).mic
        }
        onClick={() => void onClick()}
      >
        {busy ? (
          <>
            <SpinnerIcon size={14} />
            <span className="mic-btn-label">{copy.transcribing}</span>
          </>
        ) : recording ? (
          <>
            <span className="mic-pulse-dot" aria-hidden="true" />
            <StopIcon size={12} />
            <span className="mic-btn-label">{copy.stop}</span>
            <span className="mic-bars" aria-hidden="true">
              {BAR_WEIGHTS.map((weight, index) => {
                const height = Math.max(22, Math.min(100, Math.round(24 + level * weight * 76)));
                return <span key={index} className="mic-bar" style={{ height: `${height}%` }} />;
              })}
            </span>
          </>
        ) : (
          <>
            <MicIcon size={15} />
            <span className="mic-btn-label">{copy.mic}</span>
          </>
        )}
      </button>
    </div>
  );
});
