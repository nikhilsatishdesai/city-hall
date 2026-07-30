/**
 * Simulation state construction.
 *
 * `createSimState` is the only place a fresh city is built. Game modes and
 * difficulty presets are applied here as concrete starting conditions rather
 * than hidden runtime multipliers, so a Crisis Start really is a city with
 * worse infrastructure and live incidents — not a city that is being cheated.
 */
import type { GameContent } from '@/data/loaders';
import type {
  BudgetState,
  CitizenAgent,
  DifficultyId,
  DistrictId,
  DistrictState,
  GameModeId,
  LawOrderState,
  MetricId,
  SimState,
  StatsState,
  SystemId,
  SystemState,
  WeatherState,
  WorldState,
} from './types';
import { createRng, nextFloat, nextInt, pick } from './prng';
import { clamp } from './util';
import { MINUTES_PER_DAY } from './clock';
import { NODES_BY_DISTRICT } from '@/data/content/city-layout';

export const SCHEMA_VERSION = 3;

export const SYSTEM_IDS: readonly SystemId[] = [
  'electricity',
  'water',
  'mobility',
  'health',
  'fire_disaster',
  'law_order',
  'economy',
  'governance',
];

export const DISTRICT_IDS: readonly DistrictId[] = [
  'civic_centre',
  'old_town',
  'riverside',
  'industrial_belt',
  'university_heights',
];

export const METRIC_IDS: readonly MetricId[] = [
  'infrastructureReliability',
  'financialStability',
  'publicSafety',
  'publicHealth',
  'mobility',
  'environmentalQuality',
  'economicVitality',
  'publicTrust',
  'civilLiberties',
  'institutionalIntegrity',
  'inequality',
  'resilience',
];

/** Metrics where a lower raw number is better. */
export const INVERTED_METRICS: ReadonlySet<MetricId> = new Set<MetricId>(['inequality']);

export interface CustomCityOptions {
  seed?: number;
  infrastructureCondition?: number;
  startingBudget?: number;
  unemployment?: number;
  inequality?: number;
  crimePressure?: number;
  publicTrust?: number;
  disasterFrequency?: number;
}

export interface NewGameOptions {
  mode: GameModeId;
  difficulty: DifficultyId;
  seed?: number;
  custom?: CustomCityOptions;
}

/** Number of visible representative citizens. Aggregate stats stay authoritative. */
const CITIZEN_COUNT = 52;

/** Term length for the bounded mode: four in-game years. */
export const TERM_DAYS = 4 * 365;

function emptyMetrics(): Record<MetricId, number> {
  const out = {} as Record<MetricId, number>;
  for (const id of METRIC_IDS) out[id] = 50;
  return out;
}

function initialStats(): StatsState {
  return {
    incidentsDetected: 0,
    incidentsResolved: 0,
    incidentsEscalated: 0,
    incidentsPrevented: 0,
    cascadesTriggered: 0,
    cascadesPrevented: 0,
    emergencyPowersUsed: 0,
    totalSpend: 0,
    emergencySpend: 0,
    maintenanceSpend: 0,
    peakDebt: 0,
    daysInsolvent: 0,
    metricHistory: [],
  };
}

export function createSimState(content: GameContent, options: NewGameOptions): SimState {
  const custom = options.custom ?? {};
  const seed = options.seed ?? custom.seed ?? content.meta.defaultSeed;
  const rng = createRng(seed);
  const diff = content.difficultyById[options.difficulty] ?? content.difficultyById['standard']!;

  /* ---- mode-driven starting adjustments ---- */
  const crisis = options.mode === 'crisis';
  const isCustom = options.mode === 'custom';

  // Difficulty shifts starting condition and reserves, not hidden rolls.
  const conditionShift =
    (1 - diff.degradation) * 18 + (crisis ? -16 : 0) + (isCustom ? (custom.infrastructureCondition ?? 68) - 68 : 0);
  const reserveScale = 1 / diff.degradation;

  /* ---- systems ---- */
  const systems = {} as Record<SystemId, SystemState>;
  for (const s of content.systems) {
    const conditionBase = clamp(s.condition + conditionShift, 12, 100);
    systems[s.id] = {
      id: s.id,
      baseCapacity: s.capacity,
      demand: s.demand,
      condition: conditionBase,
      staffing: clamp(s.staffing + (crisis ? -6 : 0)),
      coverage: clamp(s.coverage + (crisis ? -5 : 0)),
      reserve: clamp(s.reserve * reserveScale),
      maintenanceBacklog: clamp(
        s.maintenanceBacklog * diff.degradation + (crisis ? 14 : 0) - (isCustom ? ((custom.infrastructureCondition ?? 68) - 68) * 0.5 : 0),
      ),
      operatingCost: s.operatingCost,
      disruption: 0,
      dependencyDisruption: 0,
      upgradeBonus: 0,
      redundancy: clamp(0.12 + (1 - diff.cascadeStrength) * 0.1, 0, 1),
      serviceQuality: 60,
      trend: [],
    };
  }

  /* ---- districts ---- */
  const districts = {} as Record<DistrictId, DistrictState>;
  for (const d of content.districts) {
    const service = {} as Record<SystemId, number>;
    for (const id of SYSTEM_IDS) service[id] = clamp(systems[id]!.coverage);
    const crimeSeed = isCustom ? (custom.crimePressure ?? 30) : 26;
    districts[d.id] = {
      id: d.id,
      trust: clamp(
        (isCustom ? (custom.publicTrust ?? d.baselineTrust) : d.baselineTrust) + (crisis ? -7 : 0),
      ),
      crimePressure: clamp(
        crimeSeed * (d.vulnerabilities['crime'] ?? 1) + (crisis ? 10 : 0) + (d.income < 50 ? 6 : 0),
      ),
      disorder: crisis ? 12 : 3,
      grievance: clamp(14 + (crisis ? 16 : 0) + (100 - d.income) * 0.12),
      patrolShare: 0.2,
      patrolCoverage: clamp(systems.law_order.coverage),
      service,
      outage: 0,
      flooding: 0,
      leak: 0,
      waste: clamp(8 + (crisis ? 16 : 0)),
      pollution: clamp(18 * (d.vulnerabilities['pollution'] ?? 1)),
      darkness: clamp(10 + (crisis ? 12 : 0)),
      congestion: clamp(28 * (d.vulnerabilities['traffic'] ?? 1)),
      hospitalPressure: clamp(30 + (crisis ? 18 : 0)),
      commercialActivity: clamp(58 + (d.income - 50) * 0.5 - (crisis ? 10 : 0)),
      unemployment: clamp(
        (isCustom ? (custom.unemployment ?? 12) : 12) + (60 - d.income) * 0.18 + (crisis ? 3 : 0),
      ),
      vulnerabilities: { ...d.vulnerabilities },
    };
  }

  /* ---- world ---- */
  const startTreasury = isCustom ? (custom.startingBudget ?? content.world.treasury) : content.world.treasury;
  const world: WorldState = {
    population: content.world.population,
    treasury: Math.round(startTreasury * (crisis ? 0.62 : 1) * (1 / Math.sqrt(diff.degradation))),
    emergencyReserve: Math.round(content.world.emergencyReserve * reserveScale * (crisis ? 0.5 : 1)),
    debt: content.world.debt * (crisis ? 1.45 : 1),
    dailyRevenue: content.world.dailyRevenue,
    dailyOperatingCost: content.world.dailyOperatingCost,
    publicTrust: clamp(
      (isCustom ? (custom.publicTrust ?? content.world.publicTrust) : content.world.publicTrust) -
        (crisis ? 9 : 0),
    ),
    approval: clamp(content.world.publicTrust - (crisis ? 12 : 0)),
    councilSupport: clamp(58 - (crisis ? 10 : 0)),
    transparency: clamp(60 - (crisis ? 8 : 0)),
    civilLiberties: content.world.civilLiberties,
    institutionalIntegrity: clamp(content.world.institutionalIntegrity - (crisis ? 8 : 0)),
    corruptionExposure: crisis ? 14 : 5,
    civilServiceMorale: clamp(64 - (crisis ? 12 : 0)),
    communicationCredibility: clamp(62 - (crisis ? 10 : 0)),
    grievanceBacklog: clamp(16 + (crisis ? 18 : 0)),
    inequality: clamp(isCustom ? (custom.inequality ?? content.world.inequality) : content.world.inequality),
    environment: clamp(content.world.environment - (crisis ? 7 : 0)),
    unemployment: clamp(isCustom ? (custom.unemployment ?? 12) : 12),
    businessConfidence: clamp(58 - (crisis ? 12 : 0)),
    interestRate: 3.2 + (crisis ? 1.1 : 0),
  };

  /* ---- law and order ---- */
  const law: LawOrderState = {
    officers: clamp(systems.law_order.staffing),
    detectiveCapacity: clamp(58 - (crisis ? 10 : 0)),
    communityRelations: clamp(56 - (crisis ? 12 : 0)),
    training: clamp(58 - (crisis ? 8 : 0)),
    fatigue: clamp(22 + (crisis ? 16 : 0)),
    misconductRisk: clamp(18 + (crisis ? 12 : 0)),
    organisedCrimeInfluence: clamp(16 + (crisis ? 14 : 0)),
    cyberReadiness: clamp(52 - (crisis ? 12 : 0)),
    detentionCapacity: 60,
    detentionUsed: crisis ? 32 : 14,
    publicOrderPressure: clamp(12 + (crisis ? 22 : 0)),
    reportingRate: clamp(world.publicTrust * 0.8 + 12),
    clearanceRate: clamp(58 - (crisis ? 10 : 0)),
    investigations: [],
    emergencyPowers: [],
    crimesReported: 0,
    crimesCleared: 0,
    protestsHeld: 0,
    protestsEscalated: 0,
    misconductSubstantiated: 0,
    corruptionSubstantiated: 0,
  };

  /* ---- weather ---- */
  const disasterFreq = isCustom ? (custom.disasterFrequency ?? 1) : 1;
  const weather: WeatherState = {
    current: crisis ? 'heatwave' : 'clear',
    untilTick: nextInt(rng, 240, 720),
    intensity: crisis ? 0.8 : 0.4,
    reservoir: clamp(crisis ? 52 : 74),
    rainfallLoad: 0,
    temperature: crisis ? 36 : 22,
    forecast: 'clear',
  };

  /* ---- budget ---- */
  const allocation = {} as Record<SystemId, number>;
  for (const id of SYSTEM_IDS) allocation[id] = 1;
  const budget: BudgetState = {
    allocation,
    maintenanceSpend: crisis ? 2 : 6,
    ledger: [],
    committed: 0,
    taxModifier: 1,
    serviceFeeModifier: 1,
  };

  /* ---- buildings ---- */
  const buildings: SimState['buildings'] = {};
  for (const b of content.buildings) {
    buildings[b.id] = {
      id: b.id,
      district: b.district,
      condition: clamp(b.condition + conditionShift + nextInt(rng, -6, 6)),
      staffing: clamp(b.staffing + (crisis ? -6 : 0)),
      capacity: b.capacity,
      incidentIds: [],
      visual: 'normal',
      powered: true,
      backupMinutes: b.backup ? 240 : 0,
      upgrades: [],
    };
  }

  /* ---- representative citizens ---- */
  const citizens: CitizenAgent[] = [];
  const weightedDistricts: DistrictId[] = [];
  for (const d of content.districts) {
    const count = Math.max(1, Math.round(d.populationShare * 20));
    for (let i = 0; i < count; i++) weightedDistricts.push(d.id);
  }
  for (let i = 0; i < CITIZEN_COUNT; i++) {
    const home = pick(rng, weightedDistricts) ?? 'civic_centre';
    const work = pick(rng, weightedDistricts) ?? 'civic_centre';
    const homeNodes = NODES_BY_DISTRICT[home];
    const workNodes = NODES_BY_DISTRICT[work];
    citizens.push({
      id: `c${i}`,
      home,
      work,
      activity: 'home',
      mood: clamp(58 + nextInt(rng, -12, 12)),
      nodeA: pick(rng, homeNodes) ?? 'n3_3',
      nodeB: pick(rng, workNodes) ?? 'n3_3',
      phase: nextFloat(rng),
      affectedBy: [],
    });
  }

  const state: SimState = {
    schemaVersion: SCHEMA_VERSION,
    // Tick 0 is the configured start time (06:00), so the session opens in
    // morning light. Do not offset here — `simulationStart` already carries it.
    tick: 0,
    seed,
    rng,
    mode: options.mode,
    difficulty: options.difficulty,
    speed: 1,
    nextId: 1,
    systems,
    districts,
    buildings,
    world,
    law,
    weather,
    incidents: [],
    cooldowns: {},
    riskMods: [],
    vulnerabilityMods: [],
    workOrders: [],
    policies: {},
    budget,
    dispatch: [],
    citizens,
    flags: {},
    history: [],
    log: [],
    metrics: emptyMetrics(),
    stats: initialStats(),
    termEndTick: options.mode === 'term' ? TERM_DAYS * MINUTES_PER_DAY : undefined,
  };

  if (disasterFreq !== 1) {
    state.flags['__disaster_frequency'] = 0;
    // Encoded as a persistent risk modifier so it shows up in the risk breakdown.
    state.riskMods.push({
      id: 'custom_disaster_frequency',
      category: 'weather',
      mul: disasterFreq,
      expiresTick: Number.MAX_SAFE_INTEGER,
      source: 'Custom city setting',
    });
    state.riskMods.push({
      id: 'custom_disaster_frequency_disaster',
      category: 'disaster',
      mul: disasterFreq,
      expiresTick: Number.MAX_SAFE_INTEGER,
      source: 'Custom city setting',
    });
  }

  return state;
}

/** Mint a deterministic entity id. */
export function mintId(state: SimState, prefix: string): string {
  const id = `${prefix}_${state.nextId}`;
  state.nextId += 1;
  return id;
}
