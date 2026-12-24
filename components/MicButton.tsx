"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { TranscribeResponse } from "@/lib/contracts";
import { micStartErrorMessage } from "@/lib/mic-errors";
import { micLevelFromTimeDomain, smoothMicLevel } from "@/lib/mic-level";

type MicButtonProps = {
  disabled?: boolean;
  stopSignal?: number;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
};

function pickMimeType(): { mimeType: string; filename: string } {
  if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported("audio/webm")) {
    return { mimeType: "audio/webm", filename: "answer.webm" };
  }
  return { mimeType: "audio/mp4", filename: "answer.mp4" };
}

async function readError(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string };
    return data.error ?? "आवाज़ नहीं भेजी जा सकी। Could not send the recording.";
  } catch {
    return "आवाज़ नहीं भेजी जा सकी। Could not send the recording.";
  }
}

export function MicButton({ disabled, stopSignal = 0, onTranscript, onError }: MicButtonProps) {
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

  const stopAndSend = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder || stoppingRef.current || recorder.state === "inactive") {
      return;
    }
    stoppingRef.current = true;
    setRecording(false);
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
      const filename = blob.type.includes("mp4") ? "answer.mp4" : picked.filename;
      const form = new FormData();
      form.append("file", blob, filename);
      const response = await fetch("/api/transcribe", { method: "POST", body: form });
      if (!response.ok) {
        throw new Error(await readError(response));
      }
      const data = (await response.json()) as TranscribeResponse;
      onTranscript(data.transcript);
    } catch (error) {
      onError(error instanceof Error ? error.message : "आवाज़ समझ नहीं आई। Could not transcribe.");
    } finally {
      stoppingRef.current = false;
      setBusy(false);
    }
  }, [onError, onTranscript]);

  useEffect(() => {
    if (!stopSignal || !recording) {
      return;
    }
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }
    void stopAndSend();
  }, [stopSignal, recording, stopAndSend]);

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
      setRecording(true);
      timerRef.current = window.setTimeout(() => {
        void stopAndSend();
      }, 30_000);
    } catch (error) {
      stopMeter();
      onError(micStartErrorMessage(error));
    }
  }

  return (
    <div className="mic-control">
      <button className="button secondary" type="button" disabled={disabled || busy} onClick={() => void onClick()}>
        {busy ? "लिखाई हो रही है। Transcribing..." : recording ? "Stop" : "Mic"}
      </button>
      {recording ? (
        <div className="mic-level" aria-hidden="true">
          <div className="mic-level-fill" style={{ width: `${Math.round(level * 100)}%` }} />
        </div>
      ) : null}
    </div>
  );
}
