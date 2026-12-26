const SOUND_KEY = "pustak_saathi_sound_muted_v1";

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function isSoundMuted(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(SOUND_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSoundMuted(muted: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SOUND_KEY, muted ? "1" : "0");
  } catch {
    // Private mode may block storage.
  }
}

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") {
    return null;
  }
  if (isSoundMuted() || prefersReducedMotion()) {
    return null;
  }
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }
    if (!sharedCtx || sharedCtx.state === "closed") {
      sharedCtx = new AudioCtx();
    }
    if (sharedCtx.state === "suspended") {
      void sharedCtx.resume().catch(() => undefined);
    }
    return sharedCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  freqStart: number,
  freqEnd: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = "sine",
  delay = 0,
): void {
  const now = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, now);
  osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playPageTurnSound(): void {
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }
  try {
    const sampleCount = Math.floor(ctx.sampleRate * 0.09);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i += 1) {
      const env = Math.sin((i / sampleCount) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env * 0.16;
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1600, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(680, ctx.currentTime + 0.09);
    filter.Q.value = 0.85;
    const gain = ctx.createGain();
    gain.gain.value = 0.12;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    source.start();
  } catch {
    // Ignore audio synthesis failures.
  }
}

export function playQuizCorrectSound(): void {
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }
  try {
    playTone(ctx, 523.25, 523.25, 0.13, 0.06, "triangle", 0);
    playTone(ctx, 659.25, 659.25, 0.19, 0.07, "triangle", 0.08);
  } catch {
    // Ignore audio synthesis failures.
  }
}

export function playQuizWrongSound(): void {
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }
  try {
    playTone(ctx, 250, 195, 0.18, 0.05, "sine", 0);
  } catch {
    // Ignore audio synthesis failures.
  }
}

export function playCelebrationSound(): void {
  const ctx = getAudioContext();
  if (!ctx) {
    return;
  }
  try {
    playTone(ctx, 523.25, 523.25, 0.14, 0.06, "triangle", 0);
    playTone(ctx, 659.25, 659.25, 0.14, 0.06, "triangle", 0.09);
    playTone(ctx, 783.99, 783.99, 0.24, 0.07, "triangle", 0.18);
  } catch {
    // Ignore audio synthesis failures.
  }
}
