/**
 * Weather as a pressure generator, not a meteorological model.
 *
 * Conditions run for a bounded number of ticks and then transition using a
 * seeded Markov-ish table. Each condition moves reservoir level, rainfall load
 * and temperature, which the incident engine reads as risk multipliers.
 */
import type { SimState, Weather } from './types';
import { chance, nextInt, pickWeighted } from './prng';
import { clamp, round } from './util';

interface WeatherProfile {
  /** Minimum and maximum duration in sim minutes. */
  duration: [number, number];
  temperature: [number, number];
  /** Per-day reservoir change. */
  reservoir: number;
  rainfall: number;
  intensity: [number, number];
}

const PROFILES: Record<Weather, WeatherProfile> = {
  clear: { duration: [720, 2880], temperature: [16, 26], reservoir: -0.6, rainfall: -2.5, intensity: [0.2, 0.5] },
  heatwave: { duration: [1440, 4320], temperature: [32, 41], reservoir: -2.6, rainfall: -3.5, intensity: [0.6, 1] },
  heavy_rain: { duration: [360, 1440], temperature: [12, 20], reservoir: 3.4, rainfall: 9, intensity: [0.5, 0.9] },
  storm: { duration: [240, 900], temperature: [11, 19], reservoir: 4.2, rainfall: 13, intensity: [0.7, 1] },
  cold_snap: { duration: [720, 2880], temperature: [-3, 6], reservoir: 0.3, rainfall: 0.5, intensity: [0.5, 0.9] },
  dry_windy: { duration: [480, 1800], temperature: [20, 30], reservoir: -1.6, rainfall: -3, intensity: [0.4, 0.8] },
};

/** Transition weights. Weather tends to persist in seasonal runs. */
const TRANSITIONS: Record<Weather, Partial<Record<Weather, number>>> = {
  clear: { clear: 3.2, heatwave: 1.1, heavy_rain: 1.6, dry_windy: 1.2, cold_snap: 0.7, storm: 0.4 },
  heatwave: { heatwave: 1.8, clear: 2.4, dry_windy: 1.5, storm: 0.9, heavy_rain: 0.7, cold_snap: 0.2 },
  heavy_rain: { clear: 2.6, heavy_rain: 1.2, storm: 1.4, cold_snap: 0.9, dry_windy: 0.5, heatwave: 0.3 },
  storm: { heavy_rain: 2.2, clear: 2.4, storm: 0.6, cold_snap: 0.8, dry_windy: 0.6, heatwave: 0.2 },
  cold_snap: { clear: 2.8, cold_snap: 1.4, heavy_rain: 1.1, storm: 0.6, dry_windy: 0.5, heatwave: 0.2 },
  dry_windy: { clear: 2.6, dry_windy: 1.3, heatwave: 1.4, heavy_rain: 1.0, storm: 0.7, cold_snap: 0.4 },
};

const ALL: Weather[] = ['clear', 'heatwave', 'heavy_rain', 'storm', 'cold_snap', 'dry_windy'];

/** Advance the weather state. Called on the evaluation tick. */
export function updateWeather(state: SimState, disasterFrequency = 1): Weather | null {
  const w = state.weather;
  let changed: Weather | null = null;

  if (state.tick >= w.untilTick) {
    const weights = TRANSITIONS[w.current];
    const next =
      pickWeighted(state.rng, ALL, (candidate) => {
        const base = weights[candidate] ?? 0.3;
        // Extreme conditions scale with the custom disaster-frequency setting.
        const extreme = candidate === 'storm' || candidate === 'heatwave' || candidate === 'heavy_rain';
        return base * (extreme ? disasterFrequency : 1);
      }) ?? 'clear';
    const profile = PROFILES[next];
    w.current = next;
    w.untilTick = state.tick + nextInt(state.rng, profile.duration[0], profile.duration[1]);
    w.intensity = round(
      profile.intensity[0] +
        (profile.intensity[1] - profile.intensity[0]) * (nextInt(state.rng, 0, 1000) / 1000),
      3,
    );
    changed = next;
  }

  const profile = PROFILES[w.current];
  // Temperature drifts toward the profile range.
  const targetTemp =
    profile.temperature[0] + (profile.temperature[1] - profile.temperature[0]) * w.intensity;
  w.temperature = round(w.temperature + (targetTemp - w.temperature) * 0.05, 2);

  // Profile figures are per in-game day; this runs on the 10-minute evaluation tick.
  const dayFraction = 10 / 1440;
  w.reservoir = clamp(w.reservoir + profile.reservoir * w.intensity * dayFraction);
  // Rainfall load also drains continuously, so standing flood risk decays.
  w.rainfallLoad = clamp(w.rainfallLoad + profile.rainfall * w.intensity * dayFraction * 8);

  return changed;
}

/** Refresh the public forecast once a day. Accuracy scales with governance. */
export function updateForecast(state: SimState): void {
  const weights = TRANSITIONS[state.weather.current];
  const accurate = chance(state.rng, clamp(state.systems.governance.serviceQuality, 30, 92) / 100);
  if (accurate) {
    state.weather.forecast =
      pickWeighted(state.rng, ALL, (c) => weights[c] ?? 0.3) ?? state.weather.current;
  } else {
    state.weather.forecast = ALL[nextInt(state.rng, 0, ALL.length - 1)] ?? 'clear';
  }
}

export const WEATHER_LABEL: Record<Weather, string> = {
  clear: 'Clear',
  heatwave: 'Heatwave',
  heavy_rain: 'Heavy rain',
  storm: 'Storm',
  cold_snap: 'Cold snap',
  dry_windy: 'Dry and windy',
};

export const WEATHER_ICON: Record<Weather, string> = {
  clear: '☀',
  heatwave: '🌡',
  heavy_rain: '🌧',
  storm: '⛈',
  cold_snap: '❄',
  dry_windy: '🌬',
};
