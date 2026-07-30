/**
 * The twelve evaluation metrics.
 *
 * There is no single win score. These twelve dimensions are what the tenure
 * report grades, and they are deliberately in tension: order can be bought with
 * liberty, solvency with maintenance, speed with integrity.
 */
import type { GameContent } from '@/data/loaders';
import type { MetricId, SimState } from './types';
import { DISTRICT_IDS, INVERTED_METRICS, METRIC_IDS, SYSTEM_IDS } from './state';
import { clamp, mean, round } from './util';
import { infrastructureReliability } from './systems';
import { publicSafetyScore } from './law-order';
import { economicVitality, financialStability } from './economy';

export interface MetricMeta {
  id: MetricId;
  label: string;
  /** Short description used in tooltips and the tenure report. */
  hint: string;
  /** True when a lower raw value is better. */
  inverted: boolean;
}

export const METRIC_META: Readonly<Record<MetricId, MetricMeta>> = {
  infrastructureReliability: {
    id: 'infrastructureReliability',
    label: 'Infrastructure',
    hint: 'Power, water and transport delivering what the city asks of them.',
    inverted: false,
  },
  financialStability: {
    id: 'financialStability',
    label: 'Finances',
    hint: 'Treasury, reserve, debt and whether the day-to-day budget balances.',
    inverted: false,
  },
  publicSafety: {
    id: 'publicSafety',
    label: 'Safety',
    hint: 'Crime pressure, disorder, organised influence and case clearance.',
    inverted: false,
  },
  publicHealth: {
    id: 'publicHealth',
    label: 'Health',
    hint: 'Hospital capacity, response times, air quality and outbreak pressure.',
    inverted: false,
  },
  mobility: {
    id: 'mobility',
    label: 'Mobility',
    hint: 'Congestion, transit coverage and emergency access.',
    inverted: false,
  },
  environmentalQuality: {
    id: 'environmentalQuality',
    label: 'Environment',
    hint: 'Air, water and waste conditions across the districts.',
    inverted: false,
  },
  economicVitality: {
    id: 'economicVitality',
    label: 'Economy',
    hint: 'Commercial activity, employment and business confidence.',
    inverted: false,
  },
  publicTrust: {
    id: 'publicTrust',
    label: 'Trust',
    hint: 'Whether people believe what the administration tells them.',
    inverted: false,
  },
  civilLiberties: {
    id: 'civilLiberties',
    label: 'Liberties',
    hint: 'The cumulative cost of curfews, restrictions and surveillance.',
    inverted: false,
  },
  institutionalIntegrity: {
    id: 'institutionalIntegrity',
    label: 'Integrity',
    hint: 'Procurement controls, accountability and resistance to capture.',
    inverted: false,
  },
  inequality: {
    id: 'inequality',
    label: 'Inequality',
    hint: 'The gap between the best- and worst-served residents. Lower is better.',
    inverted: true,
  },
  resilience: {
    id: 'resilience',
    label: 'Resilience',
    hint: 'Redundancy, reserves and maintenance — the capacity to absorb a shock.',
    inverted: false,
  },
};

export function publicHealthScore(state: SimState): number {
  const pressure = mean(DISTRICT_IDS.map((d) => state.districts[d]!.hospitalPressure));
  const pollution = mean(DISTRICT_IDS.map((d) => state.districts[d]!.pollution));
  const outbreak = state.incidents.some(
    (i) => i.resolvedTick === undefined && i.tags.includes('outbreak'),
  );
  return clamp(
    state.systems.health.serviceQuality * 0.52 -
      pressure * 0.3 -
      pollution * 0.16 -
      (outbreak ? 8 : 0) +
      30,
  );
}

export function mobilityScore(state: SimState): number {
  const congestion = mean(DISTRICT_IDS.map((d) => state.districts[d]!.congestion));
  return clamp(state.systems.mobility.serviceQuality * 0.66 - congestion * 0.35 + 26);
}

export function environmentScore(state: SimState): number {
  const pollution = mean(DISTRICT_IDS.map((d) => state.districts[d]!.pollution));
  const waste = mean(DISTRICT_IDS.map((d) => state.districts[d]!.waste));
  return clamp(state.world.environment * 0.62 - pollution * 0.22 - waste * 0.2 + 24);
}

export function resilienceScore(state: SimState): number {
  const redundancy = mean(SYSTEM_IDS.map((id) => state.systems[id]!.redundancy)) * 100;
  const backlog = mean(SYSTEM_IDS.map((id) => state.systems[id]!.maintenanceBacklog));
  const reserves = mean(SYSTEM_IDS.map((id) => state.systems[id]!.reserve));
  return clamp(
    redundancy * 0.3 +
      (100 - backlog) * 0.32 +
      reserves * 1.1 * 0.14 +
      clamp(state.world.emergencyReserve / 3.2, 0, 100) * 0.14 +
      mean(SYSTEM_IDS.map((id) => state.systems[id]!.condition)) * 0.1,
  );
}

/**
 * Inequality is measured from the actual spread of lived service between
 * districts, not just a headline number. A city that neglects one district
 * cannot hide it behind a healthy average.
 */
export function inequalityScore(state: SimState): number {
  const perDistrict = DISTRICT_IDS.map((id) => {
    const d = state.districts[id]!;
    return mean([
      d.service.electricity,
      d.service.water,
      d.service.mobility,
      d.service.health,
      d.service.law_order,
      d.trust,
    ]);
  });
  const spread = Math.max(...perDistrict) - Math.min(...perDistrict);
  return clamp(state.world.inequality * 0.55 + spread * 1.2);
}

export function recomputeMetrics(state: SimState, content: GameContent): void {
  const m = state.metrics;
  m.infrastructureReliability = round(infrastructureReliability(state), 2);
  m.financialStability = round(financialStability(state, content), 2);
  m.publicSafety = round(publicSafetyScore(state), 2);
  m.publicHealth = round(publicHealthScore(state), 2);
  m.mobility = round(mobilityScore(state), 2);
  m.environmentalQuality = round(environmentScore(state), 2);
  m.economicVitality = round(economicVitality(state), 2);
  m.publicTrust = round(state.world.publicTrust, 2);
  m.civilLiberties = round(state.world.civilLiberties, 2);
  m.institutionalIntegrity = round(state.world.institutionalIntegrity, 2);
  m.inequality = round(inequalityScore(state), 2);
  m.resilience = round(resilienceScore(state), 2);
}

/** Sample the metrics once per in-game day for the tenure report chart. */
export function sampleMetricHistory(state: SimState): void {
  const day = Math.floor(state.tick / 1440);
  const values = {} as Record<MetricId, number>;
  for (const id of METRIC_IDS) values[id] = state.metrics[id];
  state.stats.metricHistory.push({ day, values });
  // Keep a bounded series; four in-game years is 1460 samples, which is fine.
  while (state.stats.metricHistory.length > 1600) state.stats.metricHistory.shift();
}

/**
 * Normalise a metric so higher is always better. Used for the report and for
 * the composite "city character" summary.
 */
export function normalisedMetric(id: MetricId, value: number): number {
  return INVERTED_METRICS.has(id) ? clamp(100 - value) : clamp(value);
}

/** A single headline figure, used only for ordering saves — never as a "win score". */
export function compositeScore(state: SimState): number {
  return round(
    mean(METRIC_IDS.map((id) => normalisedMetric(id, state.metrics[id]))),
    1,
  );
}
