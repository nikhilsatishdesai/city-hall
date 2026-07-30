/**
 * Municipal finance and governance.
 *
 * Revenue follows employment, commerce, industry, reliability, safety and trust.
 * Expenditure covers department operations, debt service, standing policies and
 * work orders. Trust has inertia and falls faster than it recovers.
 */
import type { GameContent } from '@/data/loaders';
import type { DayLedger, SimState } from './types';
import { DISTRICT_IDS, SYSTEM_IDS } from './state';
import { approach, clamp, mean, round } from './util';
import { infrastructureReliability } from './systems';
import { publicSafetyScore } from './law-order';

const TICK_DAY_FRACTION = 10 / 1440;

/* ------------------------------------------------------------------ *
 * Daily revenue and expenditure
 * ------------------------------------------------------------------ */

export interface DailyProjection {
  revenue: number;
  operating: number;
  debtService: number;
  policies: number;
  workOrders: number;
  net: number;
}

export function projectDaily(state: SimState, content: GameContent): DailyProjection {
  const w = state.world;
  const commerce = mean(DISTRICT_IDS.map((d) => state.districts[d]!.commercialActivity));
  const reliability = infrastructureReliability(state);
  const safety = publicSafetyScore(state);

  const employmentFactor = clamp(1.25 - w.unemployment / 55, 0.55, 1.25);
  const revenue =
    content.world.dailyRevenue *
    state.budget.taxModifier *
    employmentFactor *
    (0.62 + commerce / 260 + reliability / 420 + safety / 620 + w.publicTrust / 900) *
    (0.9 + state.systems.economy.serviceQuality / 500);

  let operating = 0;
  for (const id of SYSTEM_IDS) {
    const s = state.systems[id];
    if (!s) continue;
    operating += s.operatingCost * (state.budget.allocation[id] ?? 1) * 0.28;
  }
  operating += state.budget.maintenanceSpend;

  const debtService = (w.debt * (w.interestRate / 100)) / 365;

  let policies = 0;
  for (const p of Object.values(state.policies)) policies += p.dailyCost;

  const workOrders = state.workOrders
    .filter((o) => !o.cancelled && o.completeTick > state.tick)
    .reduce((sum, o) => sum + o.cost, 0);

  const net = revenue - operating - debtService - policies;
  return {
    revenue: round(revenue, 2),
    operating: round(operating, 2),
    debtService: round(debtService, 2),
    policies: round(policies, 2),
    workOrders: round(workOrders, 2),
    net: round(net, 2),
  };
}

/** Seven-day forward projection for the budget panel. */
export function projectWeek(state: SimState, content: GameContent): { day: number; net: number; closing: number }[] {
  const daily = projectDaily(state, content);
  const out: { day: number; net: number; closing: number }[] = [];
  let closing = state.world.treasury;
  // Work orders land on the day they complete, so they are charged once.
  for (let i = 1; i <= 7; i++) {
    const dayStartTick = state.tick + (i - 1) * 1440;
    const dayEndTick = dayStartTick + 1440;
    const committed = state.workOrders
      .filter((o) => !o.cancelled && o.completeTick >= dayStartTick && o.completeTick < dayEndTick)
      .reduce((sum, o) => sum + o.cost, 0);
    const net = round(daily.net - committed, 2);
    closing = round(closing + net, 2);
    out.push({ day: i, net, closing });
  }
  return out;
}

/** Close the in-game day: bill everything and record the ledger row. */
export function runDailyLedger(state: SimState, content: GameContent): DayLedger {
  const projection = projectDaily(state, content);
  const w = state.world;

  w.dailyRevenue = projection.revenue;
  w.dailyOperatingCost = projection.operating + projection.policies;

  const emergencySpendToday = 0; // Emergency actions are billed at the point of use.
  const net = projection.revenue - projection.operating - projection.debtService - projection.policies;
  w.treasury = round(w.treasury + net, 2);

  // Interest capitalises if the treasury cannot cover it.
  if (w.treasury < 0) {
    w.debt = round(w.debt - w.treasury, 2);
    w.treasury = 0;
    state.stats.daysInsolvent += 1;
  } else if (state.stats.daysInsolvent > 0 && net > 0) {
    state.stats.daysInsolvent = Math.max(0, state.stats.daysInsolvent - 1);
  }
  state.stats.peakDebt = Math.max(state.stats.peakDebt, w.debt);
  state.stats.maintenanceSpend += state.budget.maintenanceSpend;

  const day = Math.floor(state.tick / 1440);
  const row: DayLedger = {
    day,
    revenue: projection.revenue,
    operating: projection.operating,
    debtService: projection.debtService,
    policies: projection.policies,
    workOrders: projection.workOrders,
    emergency: emergencySpendToday,
    net: round(net, 2),
    closing: w.treasury,
  };
  state.budget.ledger.push(row);
  while (state.budget.ledger.length > 14) state.budget.ledger.shift();

  // The emergency reserve tops itself up from surplus, slowly.
  if (net > 0 && w.emergencyReserve < 300) {
    const topUp = Math.min(net * 0.12, 300 - w.emergencyReserve);
    w.emergencyReserve = round(w.emergencyReserve + topUp, 2);
    w.treasury = round(w.treasury - topUp, 2);
  }

  return row;
}

/* ------------------------------------------------------------------ *
 * Macroeconomic drift
 * ------------------------------------------------------------------ */

export function updateEconomy(state: SimState): void {
  const w = state.world;
  const commerce = mean(DISTRICT_IDS.map((d) => state.districts[d]!.commercialActivity));
  const reliability = infrastructureReliability(state);
  const safety = publicSafetyScore(state);

  const confidenceTarget = clamp(
    commerce * 0.4 + reliability * 0.26 + safety * 0.18 + w.institutionalIntegrity * 0.16 - w.debt / 26,
  );
  w.businessConfidence = round(approach(w.businessConfidence, confidenceTarget, 0.03), 2);

  const unemploymentTarget = clamp(
    22 - commerce * 0.16 - w.businessConfidence * 0.1 + w.inequality * 0.1,
    2,
    45,
  );
  w.unemployment = round(approach(w.unemployment, unemploymentTarget, 0.02), 2);

  const inequalityTarget = clamp(
    38 + w.unemployment * 0.5 - state.systems.governance.serviceQuality * 0.12,
  );
  w.inequality = round(approach(w.inequality, inequalityTarget, 0.012), 2);

  // Environment recovers slowly, and only if pollution pressure is low.
  const pollution = mean(DISTRICT_IDS.map((d) => state.districts[d]!.pollution));
  const environmentTarget = clamp(84 - pollution * 0.85);
  w.environment = round(approach(w.environment, environmentTarget, 0.02), 2);

  // Morale follows funding and how the workforce has been treated.
  const avgAllocation = mean(SYSTEM_IDS.map((id) => state.budget.allocation[id] ?? 1));
  const moraleTarget = clamp(38 + (avgAllocation - 1) * 60 + w.institutionalIntegrity * 0.28);
  w.civilServiceMorale = round(approach(w.civilServiceMorale, moraleTarget, 0.02), 2);
}

/* ------------------------------------------------------------------ *
 * Trust and governance
 * ------------------------------------------------------------------ */

export interface TrustBreakdown {
  service: number;
  fairness: number;
  transparency: number;
  liberties: number;
  integrity: number;
  conduct: number;
  target: number;
}

export function trustBreakdown(state: SimState): TrustBreakdown {
  const w = state.world;
  const districtTrust = DISTRICT_IDS.map((d) => state.districts[d]!.trust);
  const service = mean(SYSTEM_IDS.map((id) => state.systems[id]!.serviceQuality));
  // Fairness is the spread between the best- and worst-served districts.
  const fairness = clamp(100 - (Math.max(...districtTrust) - Math.min(...districtTrust)) * 2.4);
  const transparency = clamp(w.transparency * 0.55 + w.communicationCredibility * 0.45);
  const liberties = w.civilLiberties;
  const integrity = clamp(w.institutionalIntegrity - w.corruptionExposure * 0.4);
  const conduct = clamp(100 - state.law.misconductRisk * 0.8 + state.law.communityRelations * 0.3);

  const target = clamp(
    service * 0.3 +
      fairness * 0.14 +
      transparency * 0.16 +
      liberties * 0.12 +
      integrity * 0.16 +
      conduct * 0.12,
  );
  return { service, fairness, transparency, liberties, integrity, conduct, target };
}

export function updateTrust(state: SimState): void {
  const w = state.world;
  const b = trustBreakdown(state);
  // Trust falls faster than it recovers. This asymmetry is the whole point.
  const rate = b.target < w.publicTrust ? 0.024 : 0.009;
  w.publicTrust = round(approach(w.publicTrust, b.target, rate), 2);

  // Approval is more volatile than trust and tracks recent visible events.
  const emergencyPenalty = state.law.emergencyPowers.length * 6;
  const approvalTarget = clamp(w.publicTrust * 0.75 + w.businessConfidence * 0.2 - emergencyPenalty);
  w.approval = round(approach(w.approval, approvalTarget, 0.04), 2);

  // Council support responds to solvency, approval and scandal.
  const councilTarget = clamp(
    46 +
      w.approval * 0.3 +
      clamp(w.treasury / 22, 0, 30) -
      w.debt / 24 -
      w.corruptionExposure * 0.5 -
      state.law.emergencyPowers.length * 4,
  );
  w.councilSupport = round(approach(w.councilSupport, councilTarget, 0.02), 2);

  // Transparency and credibility decay toward a baseline unless maintained.
  w.transparency = round(approach(w.transparency, clamp(48 + w.institutionalIntegrity * 0.3), 0.008), 2);
  w.communicationCredibility = round(
    approach(w.communicationCredibility, clamp(46 + w.transparency * 0.4), 0.012),
    2,
  );
  // Exposure fades as cases close and attention moves on.
  w.corruptionExposure = round(clamp(w.corruptionExposure - 0.06 * TICK_DAY_FRACTION * 144), 2);

  // District trust follows local service, safety and fairness.
  for (const id of DISTRICT_IDS) {
    const d = state.districts[id]!;
    const localService = mean([
      d.service.electricity,
      d.service.water,
      d.service.mobility,
      d.service.health,
      d.service.law_order,
    ]);
    const target = clamp(
      localService * 0.5 +
        w.publicTrust * 0.24 +
        (100 - d.crimePressure) * 0.12 +
        (100 - d.grievance) * 0.14 -
        d.disorder * 0.3 -
        d.waste * 0.12,
    );
    const dRate = target < d.trust ? 0.022 : 0.008;
    d.trust = round(approach(d.trust, target, dRate), 2);
  }
}

/** Institutional integrity drifts toward what the controls actually support. */
export function updateIntegrity(state: SimState): void {
  const w = state.world;
  const hasProcurementReform = !!state.policies['procurement_reform'];
  const openInvestigations = state.law.investigations.filter((i) => !i.outcome).length;
  // Counterpart to the light coupling in `updateOfficerState`: integrity and
  // organised influence each affect the other, so both links stay weak enough
  // that the pair converges instead of collapsing together.
  const target = clamp(
    50 +
      w.transparency * 0.22 +
      (hasProcurementReform ? 14 : 0) +
      openInvestigations * 2 -
      state.law.organisedCrimeInfluence * 0.22 -
      state.stats.emergencyPowersUsed * 1.0,
  );
  w.institutionalIntegrity = round(approach(w.institutionalIntegrity, target, 0.01), 2);
}

/** Economic vitality score for the metrics panel. */
export function economicVitality(state: SimState): number {
  const commerce = mean(DISTRICT_IDS.map((d) => state.districts[d]!.commercialActivity));
  return clamp(
    commerce * 0.42 +
      state.world.businessConfidence * 0.3 +
      (100 - state.world.unemployment * 2.2) * 0.28,
  );
}

/** Financial stability score for the metrics panel. */
export function financialStability(state: SimState, content: GameContent): number {
  const w = state.world;
  const projection = projectDaily(state, content);
  const runway = projection.net >= 0 ? 100 : clamp((w.treasury / Math.abs(projection.net)) * 3.2, 0, 100);
  return clamp(
    clamp(w.treasury / 18, 0, 40) +
      clamp(w.emergencyReserve / 5, 0, 22) +
      runway * 0.24 -
      clamp(w.debt / 16, 0, 34) +
      18,
  );
}
