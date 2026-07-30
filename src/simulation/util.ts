/** Small numeric helpers shared across the simulation. */

export function clamp(v: number, min = 0, max = 100): number {
  return v < min ? min : v > max ? max : v;
}

export function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Move `current` toward `target` by `rate` (0..1) of the remaining gap. */
export function approach(current: number, target: number, rate: number): number {
  return current + (target - current) * clamp01(rate);
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

export function stdDev(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  let acc = 0;
  for (const v of values) acc += (v - m) * (v - m);
  return Math.sqrt(acc / values.length);
}

/** Round to a fixed number of decimals to keep serialised state compact and stable. */
export function round(v: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round(v * f) / f;
}

/** 0..100 band label used throughout the UI. */
export type Band = 'failing' | 'poor' | 'strained' | 'healthy' | 'excellent';

export function band(score: number): Band {
  if (score <= 20) return 'failing';
  if (score <= 40) return 'poor';
  if (score <= 60) return 'strained';
  if (score <= 80) return 'healthy';
  return 'excellent';
}

export const BAND_LABEL: Record<Band, string> = {
  failing: 'Failing',
  poor: 'Poor',
  strained: 'Strained',
  healthy: 'Healthy',
  excellent: 'Excellent',
};

/** Push a value onto a capped rolling series. Mutates in place. */
export function pushTrend(series: number[], value: number, cap = 48): void {
  series.push(round(value, 1));
  while (series.length > cap) series.shift();
}
