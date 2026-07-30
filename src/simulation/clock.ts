/**
 * Time model.
 *
 * One simulation tick is one in-game minute. The tick counter is the single
 * source of truth for time; wall-clock dates are derived for display only.
 * At 1x speed a day takes ~9 real minutes, which is 2.67 ticks per real second.
 */
import type { SimSpeed } from './types';

export const MINUTES_PER_HOUR = 60;
export const MINUTES_PER_DAY = 1440;

/** Cadences, in sim minutes. */
export const EVALUATION_INTERVAL = 10;
export const INCIDENT_CHECK_INTERVAL = 30;
export const DAY_INTERVAL = MINUTES_PER_DAY;

/** Sim minutes advanced per real second, per speed setting. */
export const TICKS_PER_REAL_SECOND: Record<SimSpeed, number> = {
  0: 0,
  1: 2.667,
  2: 5.334,
  4: 10.668,
};

/** Guard against unbounded catch-up after a tab has been backgrounded. */
export const MAX_TICKS_PER_FRAME = 240;

export interface SimDate {
  /** Days elapsed since the simulation start, 0-based. */
  day: number;
  hour: number;
  minute: number;
  /** 0 = Monday. */
  weekday: number;
  year: number;
  month: number;
  dayOfMonth: number;
  /** Rendering hint: 0 at midnight, 0.5 at noon. */
  dayFraction: number;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/**
 * Derive a display date from the tick counter and the configured start date.
 *
 * Deliberately UTC-only. The hour this returns feeds demand curves and incident
 * time multipliers, so reading it through the host machine's timezone would make
 * a save replay differently in another region.
 */
export function simDate(tick: number, startISO: string): SimDate {
  // Treat a bare ISO string as UTC so parsing never depends on the local zone.
  const normalised = /[zZ]|[+-]\d{2}:?\d{2}$/.test(startISO) ? startISO : `${startISO}Z`;
  const start = Date.parse(normalised);
  const base = Number.isNaN(start) ? Date.UTC(2032, 3, 1, 6, 0, 0) : start;
  const d = new Date(base + tick * 60_000);
  const minuteOfDay = d.getUTCHours() * 60 + d.getUTCMinutes();
  return {
    day: Math.floor(tick / MINUTES_PER_DAY),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: (d.getUTCDay() + 6) % 7,
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    dayOfMonth: d.getUTCDate(),
    dayFraction: minuteOfDay / MINUTES_PER_DAY,
  };
}

export function formatClock(date: SimDate): string {
  const hh = String(date.hour).padStart(2, '0');
  const mm = String(date.minute).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function formatDate(date: SimDate): string {
  const weekday = WEEKDAYS[date.weekday] ?? 'Mon';
  const month = MONTHS[date.month] ?? 'Jan';
  return `${weekday} ${date.dayOfMonth} ${month} ${date.year}`;
}

export function formatDuration(minutes: number): string {
  if (minutes <= 0) return 'now';
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h < 24) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh > 0 ? `${d}d ${rh}h` : `${d}d`;
}

/** Time-of-day bucket, used by demand curves and incident weighting. */
export type TimeOfDay = 'night' | 'morning_peak' | 'business' | 'evening_peak' | 'evening';

export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 23 || hour < 6) return 'night';
  if (hour < 9) return 'morning_peak';
  if (hour < 16) return 'business';
  if (hour < 19) return 'evening_peak';
  return 'evening';
}

/** Smooth 0..1 daylight curve: 0 at midnight, 1 at midday. */
export function daylight(dayFraction: number): number {
  // Sunrise ~06:00, sunset ~19:30.
  const t = (dayFraction - 0.25) * 2 * Math.PI;
  return Math.max(0, Math.sin(t) * 0.5 + 0.5) ** 0.8;
}
