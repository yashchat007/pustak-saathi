export const MIC_NOISE_FLOOR = 0.01;

export function rmsFromTimeDomain(samples: ArrayLike<number>): number {
  if (samples.length === 0) {
    return 0;
  }

  let sumSquares = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const centered = ((samples[index] ?? 128) - 128) / 128;
    sumSquares += centered * centered;
  }

  return Math.sqrt(sumSquares / samples.length);
}

export function scaleMicRms(rms: number): number {
  if (rms <= MIC_NOISE_FLOOR) {
    return 0;
  }
  return Math.max(0, Math.min(1, Math.sqrt(Math.max(0, rms - MIC_NOISE_FLOOR)) * 3));
}

export function micLevelFromTimeDomain(samples: ArrayLike<number>): number {
  return scaleMicRms(rmsFromTimeDomain(samples));
}

export function smoothMicLevel(previous: number, next: number): number {
  return previous * 0.7 + next * 0.3;
}
