/**
 * The eight core systems.
 *
 * Each system is modelled with capacity, demand, condition, staffing, coverage,
 * reserve, maintenance backlog and disruption. Effective capacity falls when
 * condition or staffing fall, or when an incident is disrupting the network.
 * District service is derived per district so a citywide average can look
 * healthy while one district is persistently neglected.
 */
import type { GameContent } from '@/data/loaders';
import type { DistrictId, SimState, SystemId, SystemState, Weather } from './types';
import { SYSTEM_IDS, DISTRICT_IDS } from './state';
import { approach, clamp, mean, pushTrend, round, stdDev } from './util';
import { timeOfDay, type TimeOfDay } from './clock';

/* ------------------------------------------------------------------ *
 * Effective capacity
 * ------------------------------------------------------------------ */

export function conditionFactor(condition: number): number {
  // 0.45 at zero condition, 1.05 at perfect condition.
  return 0.45 + 0.6 * (clamp(condition) / 100);
}

export function staffingFactor(staffing: number): number {
  return 0.55 + 0.5 * (clamp(staffing) / 100);
}

/**
 * Engineering margin.
 *
 * The seed expresses capacity and demand on the same 0-100 scale, which would
 * leave the city running at or above 100% load even in good condition — every
 * network permanently overloaded, with no headroom for degradation to eat into.
 * This margin is the design intent the flat scale omits: a healthy city runs at
 * roughly 80% load, and neglect is what pushes it over.
 */
export const CAPACITY_MARGIN = 1.28;

/** Combined disruption from active incidents and from failing dependencies. */
export function totalDisruption(s: SystemState): number {
  return clamp(s.disruption + s.dependencyDisruption, 0, 1);
}

export function effectiveCapacity(s: SystemState): number {
  const disruptionFactor = clamp(1 - totalDisruption(s), 0, 1);
  return (
    (s.baseCapacity * CAPACITY_MARGIN + s.upgradeBonus) *
    conditionFactor(s.condition) *
    staffingFactor(s.staffing) *
    disruptionFactor
  );
}

export function loadRatio(s: SystemState): number {
  return s.demand / Math.max(1, effectiveCapacity(s));
}

/* ------------------------------------------------------------------ *
 * Demand curves
 * ------------------------------------------------------------------ */

const BASE_DEMAND_CURVE: Record<SystemId, Record<TimeOfDay, number>> = {
  electricity: { night: 0.8, morning_peak: 1.06, business: 1.0, evening_peak: 1.2, evening: 1.1 },
  water: { night: 0.72, morning_peak: 1.22, business: 1.02, evening_peak: 1.16, evening: 1.0 },
  mobility: { night: 0.42, morning_peak: 1.42, business: 0.96, evening_peak: 1.45, evening: 0.86 },
  health: { night: 0.94, morning_peak: 1.04, business: 1.06, evening_peak: 1.04, evening: 0.98 },
  fire_disaster: { night: 1.06, morning_peak: 0.96, business: 1.0, evening_peak: 1.02, evening: 1.04 },
  law_order: { night: 1.24, morning_peak: 0.9, business: 0.94, evening_peak: 1.06, evening: 1.16 },
  economy: { night: 0.5, morning_peak: 1.1, business: 1.25, evening_peak: 1.1, evening: 0.8 },
  governance: { night: 0.4, morning_peak: 1.1, business: 1.3, evening_peak: 1.0, evening: 0.6 },
};

const WEATHER_DEMAND: Partial<Record<Weather, Partial<Record<SystemId, number>>>> = {
  heatwave: { electricity: 1.24, water: 1.2, health: 1.14, fire_disaster: 1.18 },
  cold_snap: { electricity: 1.18, health: 1.12, water: 1.06 },
  heavy_rain: { mobility: 1.12, water: 1.08, fire_disaster: 1.06 },
  storm: { mobility: 1.16, electricity: 1.08, fire_disaster: 1.14, health: 1.06 },
  dry_windy: { fire_disaster: 1.22, water: 1.08 },
  clear: {},
};

/** Recompute nominal demand for each system from the clock, weather and city state. */
export function updateDemand(state: SimState, content: GameContent, hour: number): void {
  const tod = timeOfDay(hour);
  const weekend = false; // Weekday cadence only; weekend variance adds noise without depth.
  const populationPressure = 1 + (state.world.population - content.world.population) / 400_000;

  for (const id of SYSTEM_IDS) {
    const s = state.systems[id];
    const seed = content.systemById[id];
    if (!s || !seed) continue;
    const curve = BASE_DEMAND_CURVE[id][tod];
    const weatherMul = WEATHER_DEMAND[state.weather.current]?.[id] ?? 1;

    let structural = 1;
    switch (id) {
      case 'electricity':
        // Street lighting demand, plus theft carried as persistent demand.
        structural += mean(DISTRICT_IDS.map((d) => state.districts[d]!.darkness)) / 900;
        break;
      case 'mobility':
        // Poor transit coverage pushes demand onto the road network.
        structural += (75 - s.coverage) / 300;
        break;
      case 'health':
        structural +=
          mean(DISTRICT_IDS.map((d) => state.districts[d]!.pollution)) / 500 +
          state.world.unemployment / 600;
        break;
      case 'law_order':
        structural += mean(DISTRICT_IDS.map((d) => state.districts[d]!.crimePressure)) / 260;
        break;
      case 'fire_disaster':
        structural += mean(DISTRICT_IDS.map((d) => state.districts[d]!.waste)) / 700;
        break;
      case 'economy':
        structural += state.world.debt / 4000;
        break;
      default:
        break;
    }

    const target =
      seed.demand * curve * weatherMul * structural * populationPressure * (weekend ? 0.9 : 1);
    // Demand moves smoothly so a clock boundary never produces a step change.
    s.demand = round(approach(s.demand, clamp(target, 0, 160), 0.34), 2);
  }
}

/* ------------------------------------------------------------------ *
 * Dependency propagation
 * ------------------------------------------------------------------ */

/**
 * Mandatory dependencies from the design docs. A dependency that is failing
 * imposes disruption on its dependents, which is how cascades become physical
 * rather than merely statistical.
 */
export function propagateDependencies(state: SimState, content: GameContent): void {
  // Resolve in dependency order so upstream failures reach downstream systems
  // within the same evaluation tick.
  const order: SystemId[] = [
    'economy',
    'governance',
    'electricity',
    'water',
    'mobility',
    'law_order',
    'health',
    'fire_disaster',
  ];

  /**
   * Smoothing factor. Steady state equals the current penalty, so a dependency
   * that is 20% degraded costs 20% — not a multiple of it.
   */
  const SMOOTH = 0.2;

  for (const id of order) {
    const s = state.systems[id];
    const seed = content.systemById[id];
    if (!s || !seed) continue;
    let dependencyPenalty = 0;
    for (const depId of seed.dependencies) {
      const dep = state.systems[depId];
      if (!dep) continue;
      // Only genuine shortfall propagates; a healthy dependency contributes nothing.
      const shortfall = clamp(70 - dep.serviceQuality, 0, 70) / 70;
      // Redundancy absorbs part of the shock.
      const absorbed = clamp(1 - s.redundancy, 0.4, 1);
      dependencyPenalty += shortfall * absorbed * dependencyWeight(id, depId);
    }
    s.dependencyDisruption = round(
      clamp(s.dependencyDisruption * (1 - SMOOTH) + clamp(dependencyPenalty, 0, 0.9) * SMOOTH, 0, 0.9),
      4,
    );
    // Incident-caused disruption fades as crews work the problem, with roughly a
    // four-hour half-life. It has to clear faster than incidents arrive, or a
    // long game accumulates a permanent disruption floor that no response can
    // remove.
    if (s.disruption > 0) s.disruption = round(clamp(s.disruption * 0.97, 0, 0.9), 4);
  }
}

function dependencyWeight(target: SystemId, dependency: SystemId): number {
  // Electricity failure is the most consequential single dependency.
  if (dependency === 'electricity') {
    if (target === 'water') return 0.55; // pumping
    if (target === 'mobility') return 0.4; // signals
    if (target === 'health') return 0.35; // limited backup duration
    if (target === 'law_order') return 0.2;
    return 0.25;
  }
  if (dependency === 'water') {
    if (target === 'fire_disaster') return 0.5; // suppression pressure
    if (target === 'health') return 0.4;
    return 0.2;
  }
  if (dependency === 'mobility') {
    if (target === 'health') return 0.45; // ambulance response
    if (target === 'fire_disaster') return 0.4;
    return 0.2;
  }
  if (dependency === 'economy') return 0.22; // budget starvation
  if (dependency === 'governance') return 0.18; // legitimacy and compliance
  return 0.2;
}

/* ------------------------------------------------------------------ *
 * Service quality
 * ------------------------------------------------------------------ */

export function updateServiceQuality(state: SimState): void {
  for (const id of SYSTEM_IDS) {
    const s = state.systems[id];
    if (!s) continue;
    const eff = effectiveCapacity(s);
    const supply = clamp(100 * Math.min(1, eff / Math.max(1, s.demand)));
    const districtScores = DISTRICT_IDS.map((d) => state.districts[d]!.service[id]);
    // Fairness penalises a healthy average built on a neglected district.
    const fairness = clamp(100 - stdDev(districtScores) * 2.2);
    const disruptionPenalty = totalDisruption(s) * 55;
    const backlogPenalty = s.maintenanceBacklog * 0.12;
    const target = clamp(
      supply * 0.42 +
        s.coverage * 0.22 +
        s.condition * 0.16 +
        fairness * 0.12 +
        clamp(s.reserve * 2) * 0.08 -
        disruptionPenalty -
        backlogPenalty,
    );
    s.serviceQuality = round(approach(s.serviceQuality, target, 0.3), 2);
  }
}

/** Sample the service-quality trend once per hour for sparklines. */
export function sampleTrends(state: SimState): void {
  for (const id of SYSTEM_IDS) {
    const s = state.systems[id];
    if (s) pushTrend(s.trend, s.serviceQuality);
  }
}

/* ------------------------------------------------------------------ *
 * District service levels and physical state
 * ------------------------------------------------------------------ */

export function updateDistrictService(state: SimState, content: GameContent): void {
  for (const dId of DISTRICT_IDS) {
    const d = state.districts[dId];
    const seed = content.districtById[dId];
    if (!d || !seed) continue;

    // Older infrastructure delivers a lower share of the citywide service level.
    const ageDrag = (seed.infrastructureAge - 50) * 0.12;

    for (const sId of SYSTEM_IDS) {
      const s = state.systems[sId];
      if (!s) continue;
      let local = s.serviceQuality - ageDrag;

      switch (sId) {
        case 'electricity':
          local -= d.outage * 0.85;
          break;
        case 'water':
          local -= d.leak * 0.5 + d.flooding * 0.25;
          break;
        case 'mobility':
          local -= Math.max(0, d.congestion - 40) * 0.7 + d.flooding * 0.4;
          break;
        case 'health':
          local -= d.hospitalPressure * 0.25 + d.pollution * 0.12;
          break;
        case 'fire_disaster':
          // Low water pressure directly reduces suppression capability.
          local -= d.leak * 0.3 + Math.max(0, d.congestion - 45) * 0.4;
          break;
        case 'law_order':
          local = local * 0.5 + d.patrolCoverage * 0.5 - d.disorder * 0.5;
          break;
        case 'economy':
          local = local * 0.6 + d.commercialActivity * 0.4 - d.unemployment * 0.5;
          break;
        case 'governance':
          local = local * 0.7 + d.trust * 0.3 - d.grievance * 0.25;
          break;
      }
      d.service[sId] = round(approach(d.service[sId], clamp(local), 0.28), 2);
    }
  }
}

/**
 * Physical, visible conditions recover or worsen. These are what the 3D city
 * actually renders, so they must move at a human-perceptible pace.
 */
export function updateDistrictPhysical(state: SimState, content: GameContent): void {
  const activeByDistrict = new Map<DistrictId, number>();
  for (const inc of state.incidents) {
    if (inc.resolvedTick !== undefined) continue;
    activeByDistrict.set(inc.target.districtId, (activeByDistrict.get(inc.target.districtId) ?? 0) + 1);
  }

  for (const dId of DISTRICT_IDS) {
    const d = state.districts[dId];
    const seed = content.districtById[dId];
    if (!d || !seed) continue;
    const hasActive = (activeByDistrict.get(dId) ?? 0) > 0;

    // Outages restore as the grid recovers, unless an incident holds them open.
    const gridHealth = state.systems.electricity.serviceQuality;
    d.outage = clamp(d.outage - (hasActive ? 0.25 : 1.6) * (gridHealth / 70));

    // Leaks need a crew; they persist longer than outages.
    d.leak = clamp(d.leak - (hasActive ? 0.15 : 0.9));

    // Floodwater drains, faster in dry weather.
    const drain = state.weather.current === 'heavy_rain' || state.weather.current === 'storm' ? 0.25 : 1.1;
    d.flooding = clamp(d.flooding - drain);

    // Waste accumulates when collection cannot keep up. Expressed as a target
    // rather than a per-tick ratchet so it settles instead of pinning at 100.
    const collection =
      state.systems.water.serviceQuality * 0.5 + state.systems.economy.serviceQuality * 0.5;
    d.waste = clamp(approach(d.waste, clamp(72 - collection * 0.78), 0.03));

    // Pollution tracks industry, traffic and waste, cleared by wind and rain.
    const clearing =
      state.weather.current === 'heavy_rain' || state.weather.current === 'storm'
        ? 14
        : state.weather.current === 'dry_windy'
          ? 8
          : 0;
    const pollutionTarget = clamp(
      6 +
        (seed.vulnerabilities['pollution'] ?? 1) * 14 +
        d.congestion * 0.2 +
        d.waste * 0.24 -
        clearing,
    );
    d.pollution = clamp(approach(d.pollution, pollutionTarget, 0.02));

    // Failed street lighting is an electricity consequence and a crime driver.
    const lightingTarget = clamp(d.outage * 0.6 + Math.max(0, 60 - gridHealth) * 0.4);
    d.darkness = clamp(approach(d.darkness, lightingTarget, 0.06));

    // Congestion: demand against mobility service, plus closures.
    const congestionTarget = clamp(
      22 * (seed.vulnerabilities['traffic'] ?? 1) +
        Math.max(0, 70 - state.systems.mobility.serviceQuality) * 0.85 +
        d.flooding * 0.3,
    );
    d.congestion = clamp(approach(d.congestion, congestionTarget, 0.12));

    // Hospital pressure follows health load and local health service. Being at
    // capacity is uncomfortable, not catastrophic — the curve has to leave room
    // above it for an actual surge to register.
    // The local-service term is kept light: district health service is itself
    // reduced by hospital pressure, so a strong coupling here would let the two
    // push each other to the bounds.
    const pressureTarget = clamp(
      Math.max(0, loadRatio(state.systems.health) - 0.75) * 65 +
        Math.max(0, 60 - d.service.health) * 0.45,
    );
    d.hospitalPressure = clamp(approach(d.hospitalPressure, pressureTarget, 0.1));

    // Commercial activity responds to reliability, safety and disorder.
    const commercialTarget = clamp(
      42 +
        (seed.income - 50) * 0.4 +
        state.systems.electricity.serviceQuality * 0.12 +
        state.systems.mobility.serviceQuality * 0.1 +
        state.world.businessConfidence * 0.16 -
        d.crimePressure * 0.22 -
        d.disorder * 0.6 -
        d.outage * 0.3,
    );
    d.commercialActivity = clamp(approach(d.commercialActivity, commercialTarget, 0.05));

    // Unemployment tracks the citywide rate with a district offset.
    const unemploymentTarget = clamp(
      state.world.unemployment + (55 - seed.income) * 0.16 - (d.commercialActivity - 55) * 0.1,
    );
    d.unemployment = clamp(approach(d.unemployment, unemploymentTarget, 0.04));

    // Disorder decays on its own; incidents push it up.
    d.disorder = clamp(d.disorder - 0.5);
  }
}

/* ------------------------------------------------------------------ *
 * Daily degradation and maintenance
 * ------------------------------------------------------------------ */

/**
 * Daily degradation and maintenance.
 *
 * Condition is modelled as moving toward the level the current funding actually
 * supports, rather than as unbounded decay. That matters for two reasons: the
 * overload term feeds back into condition (low condition lowers capacity, which
 * raises load, which lowers condition), so it has to be saturating or the city
 * enters an unrecoverable spiral; and the brief requires that a competent player
 * can stabilise the city, which needs a reachable equilibrium.
 *
 * Roughly, at Standard difficulty:
 *   0 MC/day maintenance  -> condition settles near failing
 *   6 MC/day (the default) -> settles poor, so the opening city is under pressure
 *   24+ MC/day            -> settles healthy
 */
export function applyDailyDegradation(state: SimState, content: GameContent): void {
  const diff = content.difficultyById[state.difficulty] ?? content.difficultyById['standard']!;
  const maintenance = state.budget.maintenanceSpend;
  const share = maintenance / SYSTEM_IDS.length;

  for (const id of SYSTEM_IDS) {
    const s = state.systems[id];
    if (!s) continue;
    const seedCapacity = content.systemById[id]?.capacity ?? s.baseCapacity;

    const load = loadRatio(s);
    // Saturating: a badly overloaded network is bad, not infinitely bad.
    const overload = Math.min(0.6, Math.max(0, load - 0.9));
    const weatherStress =
      state.weather.current === 'heatwave' || state.weather.current === 'storm' ? 1.2 : 1;
    const allocation = state.budget.allocation[id] ?? 1;

    // Backlog grows with use and shrinks with funded maintenance.
    const backlogDelta = (1.1 + overload * 5) * diff.degradation - share * 1.6;
    s.maintenanceBacklog = clamp(s.maintenanceBacklog + backlogDelta);

    // The condition the current funding can sustain.
    const supported = clamp(42 + share * 10 + (allocation - 1) * 25);
    // Deferred work and chronic overload drag it below that. The overload
    // coefficient is modest because overload already reduces service quality
    // directly through the load ratio; charging it heavily here too would
    // double-count and pull the equilibrium into permanent decline.
    const drag = s.maintenanceBacklog * 0.35 + overload * 25;
    const target = clamp(supported - drag);
    // Roughly an eight-day time constant: slow enough that neglect is a real
    // and visible decline, fast enough that funded repair work recovers within
    // a session rather than being permanently outrun by incident damage.
    s.condition = round(
      clamp(approach(s.condition, target, 0.12 * diff.degradation * weatherStress)),
      2,
    );

    // Nameplate capacity recovers toward its designed value. Fuel shortages and
    // reservoir depletion are supply constraints, not demolition, so they must
    // heal once the shortage passes.
    if (s.baseCapacity < seedCapacity) {
      s.baseCapacity = round(Math.min(seedCapacity, s.baseCapacity + seedCapacity * 0.06), 2);
    }

    // Reserves refill slowly toward the allocation level.
    s.reserve = clamp(s.reserve + (allocation - 0.95) * 3.5 - 0.2);
    s.staffing = clamp(
      approach(s.staffing, clamp(58 + (allocation - 1) * 42 + state.world.civilServiceMorale * 0.28), 0.16),
    );
    // Coverage responds to allocation and condition over time.
    s.coverage = clamp(
      approach(s.coverage, clamp(s.condition * 0.45 + s.staffing * 0.35 + (allocation - 1) * 30 + 18), 0.12),
    );
  }
}

/** Aggregate reliability across the physical networks, for metrics and UI. */
export function infrastructureReliability(state: SimState): number {
  return mean([
    state.systems.electricity.serviceQuality,
    state.systems.water.serviceQuality,
    state.systems.mobility.serviceQuality,
  ]);
}

/** Sum of active disruption, used to drive the emergency-pressure indicator. */
export function emergencyPressure(state: SimState): number {
  const activeCritical = state.incidents.filter(
    (i) => i.resolvedTick === undefined && (i.severity === 'critical' || i.severity === 'citywide'),
  ).length;
  const activeAny = state.incidents.filter((i) => i.resolvedTick === undefined).length;
  const disruption = mean(SYSTEM_IDS.map((id) => totalDisruption(state.systems[id]!))) * 100;
  return clamp(activeAny * 7 + activeCritical * 16 + disruption * 0.8);
}
