/**
 * Deterministic PRNG (sfc32) with fully serialisable state.
 *
 * The simulation never calls `Math.random()`. Every stochastic decision draws
 * from a generator whose state lives inside `SimState`, so a save file replays
 * bit-for-bit identically.
 */
import type { RngState } from './types';

/** Mix a numeric seed into four well-distributed uint32 lanes. */
export function createRng(seed: number): RngState {
  // splitmix32 to expand a single seed into four lanes.
  let s = seed >>> 0;
  const next = (): number => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = ((z ^ (z >>> 16)) * 0x21f0aaad) >>> 0;
    z = ((z ^ (z >>> 15)) * 0x735a2d97) >>> 0;
    return (z ^ (z >>> 15)) >>> 0;
  };
  const state: RngState = { a: next(), b: next(), c: next(), d: next() };
  // Discard a few outputs so early draws are well mixed.
  for (let i = 0; i < 12; i++) nextFloat(state);
  return state;
}

export function cloneRng(rng: RngState): RngState {
  return { a: rng.a, b: rng.b, c: rng.c, d: rng.d };
}

/**
 * Advance the generator and return a float in [0, 1).
 * Mutates `rng` in place — callers pass the state they own.
 */
export function nextFloat(rng: RngState): number {
  const a = rng.a >>> 0;
  const b = rng.b >>> 0;
  const c = rng.c >>> 0;
  let d = rng.d >>> 0;

  const t = (a + b) >>> 0;
  rng.a = (b ^ (b >>> 9)) >>> 0;
  rng.b = (c + (c << 3)) >>> 0;
  rng.c = ((c << 21) | (c >>> 11)) >>> 0;
  d = (d + 1) >>> 0;
  rng.d = d;
  const result = (t + d) >>> 0;
  rng.c = (rng.c + result) >>> 0;
  return result / 4294967296;
}

/** Integer in [min, max] inclusive. */
export function nextInt(rng: RngState, min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.floor(nextFloat(rng) * (max - min + 1));
}

/** Float in [min, max). */
export function nextRange(rng: RngState, min: number, max: number): number {
  return min + nextFloat(rng) * (max - min);
}

/** True with probability `p`. */
export function chance(rng: RngState, p: number): boolean {
  if (p <= 0) return false;
  if (p >= 1) return true;
  return nextFloat(rng) < p;
}

/** Uniform pick. Returns undefined for an empty list. */
export function pick<T>(rng: RngState, items: readonly T[]): T | undefined {
  if (items.length === 0) return undefined;
  return items[nextInt(rng, 0, items.length - 1)];
}

/**
 * Weighted pick. Weights must be non-negative; zero-weight entries are never
 * chosen. Returns undefined when every weight is zero.
 */
export function pickWeighted<T>(
  rng: RngState,
  items: readonly T[],
  weightOf: (item: T) => number,
): T | undefined {
  let total = 0;
  const weights: number[] = [];
  for (const item of items) {
    const w = Math.max(0, weightOf(item));
    weights.push(w);
    total += w;
  }
  if (total <= 0) return undefined;
  let roll = nextFloat(rng) * total;
  for (let i = 0; i < items.length; i++) {
    roll -= weights[i] ?? 0;
    if (roll <= 0) return items[i];
  }
  return items[items.length - 1];
}

/** Deterministic in-place Fisher-Yates shuffle of a copy. */
export function shuffled<T>(rng: RngState, items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = nextInt(rng, 0, i);
    const a = out[i] as T;
    const b = out[j] as T;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

/**
 * Approximate normal draw via the mean of four uniforms (Bates distribution),
 * scaled to unit variance. Cheap and adequate for gameplay jitter.
 */
export function nextGaussian(rng: RngState, mean = 0, stdDev = 1): number {
  const u = (nextFloat(rng) + nextFloat(rng) + nextFloat(rng) + nextFloat(rng)) / 4;
  // Bates(4) has sd = 1/(2*sqrt(3*4)) ≈ 0.1443
  return mean + ((u - 0.5) / 0.1443) * stdDev;
}
