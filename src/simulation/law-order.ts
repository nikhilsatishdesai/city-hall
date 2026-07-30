/**
 * Law and order.
 *
 * The brief is explicit that this must not be "one generic crime meter", so the
 * model keeps prevention, enforcement, investigation, community relations,
 * accountability and civil liberties as separate quantities that interact:
 *
 *  - crime pressure is driven by hardship, opportunity and organised influence,
 *    and suppressed by patrol, clearance and community relations;
 *  - patrol coverage is a finite pool distributed across districts;
 *  - investigations run on detective capacity and produce real outcomes;
 *  - deployment intensity raises fatigue, which raises misconduct risk;
 *  - lawful protest is tracked as assembly pressure, never as crime;
 *  - disorder is a separate condition from assembly;
 *  - emergency powers expire and bill civil liberties every day they run.
 */
import type { GameContent } from '@/data/loaders';
import type { DistrictId, Investigation, SimState } from './types';
import { DISTRICT_IDS } from './state';
import { approach, clamp, mean, round } from './util';
import { chance, nextFloat } from './prng';

/** Fraction of a day represented by one evaluation tick. */
const TICK_DAY_FRACTION = 10 / 1440;

/* ------------------------------------------------------------------ *
 * Patrol distribution
 * ------------------------------------------------------------------ */

/**
 * Patrol coverage is zero-sum. The officer pool is distributed by the player's
 * shares, so surging one district visibly thins another.
 */
export function updatePatrolCoverage(state: SimState): void {
  const law = state.law;
  const fatigueDrag = clamp(1 - law.fatigue / 220, 0.55, 1);
  const trainingBoost = 0.85 + law.training / 400;
  const availableOfficers = law.officers * fatigueDrag * trainingBoost;

  let shareTotal = 0;
  for (const id of DISTRICT_IDS) shareTotal += state.districts[id]!.patrolShare;
  if (shareTotal <= 0) shareTotal = 1;

  for (const id of DISTRICT_IDS) {
    const d = state.districts[id]!;
    const share = d.patrolShare / shareTotal;
    // Five districts, so an even split is 0.2 each. The 1.15 calibrates an even
    // split at the seeded officer count to roughly the seeded coverage, so the
    // city does not silently lose patrol strength in its first hours.
    const target = clamp(availableOfficers * share * DISTRICT_IDS.length * 1.15);
    d.patrolCoverage = round(approach(d.patrolCoverage, target, 0.2), 2);
  }
}

/* ------------------------------------------------------------------ *
 * Crime pressure
 * ------------------------------------------------------------------ */

export interface CrimeBreakdown {
  hardship: number;
  opportunity: number;
  organised: number;
  suppression: number;
  reporting: number;
  target: number;
}

/**
 * Explainable crime model. The UI shows this breakdown so the player can see
 * why a district is under pressure rather than just that it is.
 */
export function crimeBreakdown(state: SimState, districtId: DistrictId, content: GameContent): CrimeBreakdown {
  const d = state.districts[districtId]!;
  const seed = content.districtById[districtId]!;
  const law = state.law;

  const hardship = clamp(d.unemployment * 1.5 + state.world.inequality * 0.45 + (60 - seed.income) * 0.3);

  const opportunity = clamp(
    d.darkness * 0.42 +
      Math.max(0, 60 - d.commercialActivity) * 0.4 +
      d.outage * 0.3 +
      Math.max(0, d.congestion - 55) * 0.2,
  );

  const organised = clamp(law.organisedCrimeInfluence * 1.15 * (seed.vulnerabilities['corruption'] ?? 1));

  const suppression = clamp(
    d.patrolCoverage * 0.42 + law.clearanceRate * 0.24 + law.communityRelations * 0.2 + law.reportingRate * 0.14,
  );

  // Trust drives reporting, which drives both detection and clearance.
  const reporting = clamp(state.world.publicTrust * 0.55 + law.communityRelations * 0.45);

  const districtVuln = seed.vulnerabilities['crime'] ?? 1;
  // Suppression is deliberately weaker than the drivers it offsets. Saturating
  // patrol coverage must not be able to drive crime to zero: enforcement
  // suppresses opportunity, it does not remove hardship or organised influence.
  const target = clamp(
    (hardship * 0.3 + opportunity * 0.3 + organised * 0.22 + 18 - suppression * 0.3) * districtVuln,
  );

  return { hardship, opportunity, organised, suppression, reporting, target };
}

export function updateCrimePressure(state: SimState, content: GameContent): void {
  for (const id of DISTRICT_IDS) {
    const d = state.districts[id]!;
    const b = crimeBreakdown(state, id, content);
    // Crime pressure has inertia: enforcement suppresses quickly, prevention
    // takes effect slowly, and neither is instant.
    const rate = b.target < d.crimePressure ? 0.05 : 0.035;
    d.crimePressure = round(approach(d.crimePressure, b.target, rate), 2);
  }
}

/* ------------------------------------------------------------------ *
 * Grievance and assembly pressure
 * ------------------------------------------------------------------ */

/**
 * Grievance is the legitimate driver of lawful protest. It rises when service
 * is poor or unfair and falls when the administration responds credibly. It is
 * deliberately NOT crime pressure.
 */
export function updateGrievance(state: SimState, content: GameContent): void {
  const districtTrust = DISTRICT_IDS.map((id) => state.districts[id]!.trust);
  const fairnessGap = Math.max(...districtTrust) - Math.min(...districtTrust);

  for (const id of DISTRICT_IDS) {
    const d = state.districts[id]!;
    const seed = content.districtById[id]!;
    const serviceShortfall = clamp(
      65 - mean([d.service.electricity, d.service.water, d.service.mobility, d.service.health]),
      0,
      65,
    );
    const target = clamp(
      serviceShortfall * 0.6 +
        fairnessGap * 0.5 +
        state.world.grievanceBacklog * 0.35 +
        Math.max(0, 60 - state.world.communicationCredibility) * 0.3 +
        Math.max(0, 60 - state.world.civilLiberties) * 0.35 +
        d.unemployment * 0.4 -
        state.law.communityRelations * 0.16,
    ) * (seed.vulnerabilities['protest'] ?? 1);
    const rate = target < d.grievance ? 0.03 : 0.045;
    d.grievance = round(approach(d.grievance, clamp(target), rate), 2);
  }

  // Citywide backlog: unresolved grievance accumulates and decays slowly.
  const avgGrievance = mean(DISTRICT_IDS.map((i) => state.districts[i]!.grievance));
  state.world.grievanceBacklog = round(
    clamp(approach(state.world.grievanceBacklog, avgGrievance * 0.85, 0.02)),
    2,
  );
}

/**
 * Public-order pressure is the risk of assembly turning into disorder. It is
 * driven by grievance, misinformation, police posture and misconduct — never by
 * the mere existence of a peaceful gathering.
 */
export function updatePublicOrderPressure(state: SimState): void {
  const law = state.law;
  const avgGrievance = mean(DISTRICT_IDS.map((i) => state.districts[i]!.grievance));
  const avgDisorder = mean(DISTRICT_IDS.map((i) => state.districts[i]!.disorder));
  const forcefulPosture = state.incidents.some(
    (i) => i.resolvedTick === undefined && i.crowd?.policePosture === 'forceful',
  );

  const target = clamp(
    avgGrievance * 0.5 +
      avgDisorder * 0.6 +
      law.misconductRisk * 0.35 +
      Math.max(0, 60 - state.world.communicationCredibility) * 0.25 +
      (forcefulPosture ? 14 : 0) -
      law.communityRelations * 0.22 -
      law.training * 0.12,
  );
  law.publicOrderPressure = round(approach(law.publicOrderPressure, target, 0.06), 2);
}

/* ------------------------------------------------------------------ *
 * Fatigue, misconduct, organised crime, cyber
 * ------------------------------------------------------------------ */

export function updateOfficerState(state: SimState): void {
  const law = state.law;
  const deploymentLoad = mean(DISTRICT_IDS.map((i) => state.districts[i]!.patrolCoverage));
  const activeDisorder = mean(DISTRICT_IDS.map((i) => state.districts[i]!.disorder));
  const emergencyActive = law.emergencyPowers.length > 0;

  // Fatigue accumulates with deployment intensity and recovers with rest.
  const fatigueTarget = clamp(
    deploymentLoad * 0.5 + activeDisorder * 0.7 + (emergencyActive ? 18 : 0) - law.officers * 0.12,
  );
  law.fatigue = round(approach(law.fatigue, fatigueTarget, 0.05), 2);

  // Misconduct risk: weak training plus intense deployment is the danger case.
  const misconductTarget = clamp(
    (100 - law.training) * 0.32 +
      law.fatigue * 0.34 +
      (100 - law.communityRelations) * 0.16 +
      (emergencyActive ? 12 : 0) -
      state.world.institutionalIntegrity * 0.14,
  );
  law.misconductRisk = round(approach(law.misconductRisk, misconductTarget, 0.045), 2);

  // Organised crime grows where integrity, clearance and commerce are weak.
  // The integrity coupling is kept deliberately light: institutional integrity
  // also depends on organised influence, and a strong link in both directions
  // produces a spiral neither the player nor the city can escape.
  const organisedTarget = clamp(
    (100 - state.world.institutionalIntegrity) * 0.18 +
      (100 - law.clearanceRate) * 0.26 +
      state.world.inequality * 0.22 +
      mean(DISTRICT_IDS.map((i) => 100 - state.districts[i]!.commercialActivity)) * 0.12,
  );
  law.organisedCrimeInfluence = round(
    approach(law.organisedCrimeInfluence, organisedTarget, 0.018),
    2,
  );

  // Reporting rate follows trust and community relations directly.
  law.reportingRate = round(
    approach(law.reportingRate, clamp(state.world.publicTrust * 0.6 + law.communityRelations * 0.4), 0.06),
    2,
  );

  // Clearance follows detective capacity, reporting and training.
  const clearanceTarget = clamp(
    law.detectiveCapacity * 0.42 + law.reportingRate * 0.3 + law.training * 0.2 - law.fatigue * 0.14,
  );
  law.clearanceRate = round(approach(law.clearanceRate, clearanceTarget, 0.05), 2);

  // Detective capacity and cyber readiness recover toward their funded level.
  const lawAllocation = state.budget.allocation.law_order ?? 1;
  law.detectiveCapacity = round(
    approach(law.detectiveCapacity, clamp(46 + (lawAllocation - 1) * 45 + law.training * 0.22), 0.03),
    2,
  );
  law.cyberReadiness = round(
    approach(
      law.cyberReadiness,
      clamp(34 + (lawAllocation - 1) * 30 + state.systems.governance.serviceQuality * 0.28),
      0.02,
    ),
    2,
  );

  // Custody occupancy relaxes as cases move through.
  law.detentionUsed = clamp(
    law.detentionUsed - 0.6 + mean(DISTRICT_IDS.map((i) => state.districts[i]!.disorder)) * 0.06,
    0,
    law.detentionCapacity + 40,
  );

  law.officers = round(
    approach(law.officers, clamp(state.systems.law_order.staffing), 0.08),
    2,
  );
}

/* ------------------------------------------------------------------ *
 * Investigations
 * ------------------------------------------------------------------ */

export function advanceInvestigations(state: SimState): Investigation[] {
  const completed: Investigation[] = [];
  const law = state.law;
  const capacityFactor = clamp(law.detectiveCapacity / 60, 0.3, 1.8);

  for (const inv of law.investigations) {
    if (inv.outcome) continue;
    // Independent investigations are slower but far more credible.
    const speed = inv.rate * capacityFactor * (inv.independent ? 0.78 : 1);
    inv.progress = clamp(inv.progress + speed);
    if (inv.progress >= 100) {
      // Substantiation odds depend on the real state of the institution, not luck
      // alone: a genuinely compromised institution yields findings.
      const substantiateBase =
        inv.kind === 'misconduct'
          ? law.misconductRisk / 100
          : inv.kind === 'corruption'
            ? (100 - state.world.institutionalIntegrity) / 100
            : inv.kind === 'organised'
              ? law.organisedCrimeInfluence / 100
              : inv.kind === 'cyber'
                ? (100 - law.cyberReadiness) / 100
                : law.clearanceRate / 100;
      // Independence removes the incentive to bury an inconvenient finding.
      const p = clamp(substantiateBase * (inv.independent ? 1.25 : 0.8), 0.05, 0.95);
      const roll = nextFloat(state.rng);
      inv.outcome = roll < p ? 'substantiated' : roll < p + 0.25 ? 'inconclusive' : 'unsubstantiated';
      completed.push(inv);
    }
  }
  // Keep the list bounded; resolved investigations live on in history.
  law.investigations = law.investigations.filter((i) => !i.outcome).concat(
    law.investigations.filter((i) => i.outcome).slice(-8),
  );
  return completed;
}

/** Apply the consequences of a finished investigation. */
export function applyInvestigationOutcome(state: SimState, inv: Investigation): string {
  const law = state.law;
  const w = state.world;
  if (inv.outcome === 'substantiated') {
    switch (inv.kind) {
      case 'misconduct':
        law.misconductSubstantiated += 1;
        law.misconductRisk = clamp(law.misconductRisk - 14);
        law.training = clamp(law.training + 5);
        w.institutionalIntegrity = clamp(w.institutionalIntegrity + (inv.independent ? 8 : 3));
        w.publicTrust = clamp(w.publicTrust + (inv.independent ? 5 : 1));
        w.civilServiceMorale = clamp(w.civilServiceMorale - 6);
        return `${inv.label} substantiated. Officers held to account; misconduct risk falls.`;
      case 'corruption':
        law.corruptionSubstantiated += 1;
        w.institutionalIntegrity = clamp(w.institutionalIntegrity + (inv.independent ? 10 : 4));
        w.corruptionExposure = clamp(w.corruptionExposure + 8);
        w.councilSupport = clamp(w.councilSupport - 7);
        w.publicTrust = clamp(w.publicTrust + (inv.independent ? 4 : -2));
        law.organisedCrimeInfluence = clamp(law.organisedCrimeInfluence - 9);
        return `${inv.label} found corruption. Painful now, structurally healthier later.`;
      case 'organised':
        law.organisedCrimeInfluence = clamp(law.organisedCrimeInfluence - 15);
        law.clearanceRate = clamp(law.clearanceRate + 6);
        w.publicTrust = clamp(w.publicTrust + 4);
        return `${inv.label} succeeded. Organised influence pushed back.`;
      case 'cyber':
        law.cyberReadiness = clamp(law.cyberReadiness + 12);
        return `${inv.label} identified the intrusion route. Controls hardened.`;
      default:
        law.crimesCleared += 1;
        law.clearanceRate = clamp(law.clearanceRate + 4);
        if (inv.districtId) {
          const d = state.districts[inv.districtId];
          if (d) d.crimePressure = clamp(d.crimePressure - 9);
        }
        return `${inv.label} led to charges. Local crime pressure eases.`;
    }
  }
  if (inv.outcome === 'inconclusive') {
    w.publicTrust = clamp(w.publicTrust - 1);
    return `${inv.label} closed inconclusively. Nothing settled.`;
  }
  // Unsubstantiated. Credible only if the investigation was independent.
  if (inv.independent) {
    w.institutionalIntegrity = clamp(w.institutionalIntegrity + 3);
    w.civilServiceMorale = clamp(w.civilServiceMorale + 4);
    return `${inv.label} found no wrongdoing, and it will be believed.`;
  }
  w.publicTrust = clamp(w.publicTrust - 3);
  w.communicationCredibility = clamp(w.communicationCredibility - 4);
  return `${inv.label} cleared the department. Few people accept an internal finding.`;
}

/* ------------------------------------------------------------------ *
 * Emergency powers
 * ------------------------------------------------------------------ */

/** Bill civil liberties for every day an emergency power stays in force. */
export function tickEmergencyPowers(state: SimState): string[] {
  const messages: string[] = [];
  const remaining = [];
  for (const power of state.law.emergencyPowers) {
    if (state.tick >= power.expiresTick) {
      messages.push(`${power.label} has expired.`);
      continue;
    }
    state.world.civilLiberties = clamp(
      state.world.civilLiberties - power.libertyCostPerDay * TICK_DAY_FRACTION,
    );
    remaining.push(power);
  }
  state.law.emergencyPowers = remaining;
  return messages;
}

/** Civil liberties recover slowly once no emergency power is in force. */
export function recoverCivilLiberties(state: SimState): void {
  if (state.law.emergencyPowers.length > 0) return;
  const ceiling = clamp(72 + state.world.institutionalIntegrity * 0.25);
  if (state.world.civilLiberties < ceiling) {
    state.world.civilLiberties = round(
      clamp(state.world.civilLiberties + 0.05 * TICK_DAY_FRACTION * 144),
      3,
    );
  }
}

/* ------------------------------------------------------------------ *
 * Reported crime accounting
 * ------------------------------------------------------------------ */

/** Accrue reported/cleared crime counts for the tenure report. */
export function accrueCrimeStatistics(state: SimState): void {
  const law = state.law;
  const avgPressure = mean(DISTRICT_IDS.map((i) => state.districts[i]!.crimePressure));
  // Reported volume depends on both underlying crime and willingness to report.
  const expected = (avgPressure / 100) * (law.reportingRate / 100) * 6 * TICK_DAY_FRACTION * 24;
  const whole = Math.floor(expected);
  law.crimesReported += whole;
  if (chance(state.rng, expected - whole)) law.crimesReported += 1;
  const cleared = (law.clearanceRate / 100) * whole;
  law.crimesCleared += Math.floor(cleared);
}

/**
 * Aggregate public-safety score used by the metrics and status strip.
 * Weighted so that no single component can saturate the score — a city with no
 * street crime but a captured institution is not "perfectly safe".
 */
export function publicSafetyScore(state: SimState): number {
  const avgCrime = mean(DISTRICT_IDS.map((i) => state.districts[i]!.crimePressure));
  const avgDisorder = mean(DISTRICT_IDS.map((i) => state.districts[i]!.disorder));
  return clamp(
    (100 - avgCrime) * 0.4 +
      (100 - avgDisorder) * 0.2 +
      (100 - state.law.organisedCrimeInfluence) * 0.15 +
      state.law.clearanceRate * 0.13 +
      state.systems.law_order.serviceQuality * 0.12,
  );
}
