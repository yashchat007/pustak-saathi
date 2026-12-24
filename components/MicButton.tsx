"use client";

import { useEffect, useRef, useState } from "react";
import type { TranscribeResponse } from "@/lib/contracts";

type MicButtonProps = {
  disabled?: boolean;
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

export function MicButton({ disabled, onTranscript, onError }: MicButtonProps) {
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        window.clearTimeout(timerRef.current);
      }
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  async function stopAndSend() {
    const recorder = recorderRef.current;
    if (!recorder) {
      return;
    }
    setRecording(false);
    setBusy(true);
    const blob = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        const type = recorder.mimeType || pickMimeType().mimeType;
        resolve(new Blob(chunksRef.current, { type }));
      };
      recorder.stop();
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
      setBusy(false);
    }
  }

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
      setRecording(true);
      timerRef.current = window.setTimeout(() => {
        void stopAndSend();
      }, 30_000);
    } catch {
      onError("माइक की अनुमति नहीं मिली। Microphone permission is needed for voice answers.");
    }
  }

  return (
    <button className="button secondary" type="button" disabled={disabled || busy} onClick={() => void onClick()}>
      {busy ? "Listening..." : recording ? "Stop" : "Mic"}
    </button>
  );
}
