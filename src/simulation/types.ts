/**
 * Complete type surface for the CITY HALL simulation.
 *
 * Everything in `SimState` is plain, serialisable data: no class instances, no
 * functions, no Maps. That is what makes saves, determinism tests and
 * structural cloning trivial.
 */
import type {
  ActionClass,
  DifficultyId,
  DistrictId,
  GameModeId,
  IncidentCategory,
  OverlayId,
  Severity,
  SystemId,
  Weather,
} from '@/data/schemas';

export type { ActionClass, DifficultyId, DistrictId, GameModeId, IncidentCategory, OverlayId, Severity, SystemId, Weather };

/* ------------------------------------------------------------------ *
 * PRNG
 * ------------------------------------------------------------------ */

/** sfc32 internal state. Four uint32s, fully serialisable. */
export interface RngState {
  a: number;
  b: number;
  c: number;
  d: number;
}

/* ------------------------------------------------------------------ *
 * Systems
 * ------------------------------------------------------------------ */

export interface SystemState {
  id: SystemId;
  /** Nominal capacity before condition/staffing/disruption factors. */
  baseCapacity: number;
  demand: number;
  condition: number;
  staffing: number;
  coverage: number;
  reserve: number;
  maintenanceBacklog: number;
  operatingCost: number;
  /**
   * 0..1 disruption caused directly by active incidents and cleared by
   * responses. Decays slowly on its own.
   */
  disruption: number;
  /**
   * 0..1 disruption propagated from failing upstream systems. Recomputed each
   * evaluation tick rather than accumulated, so a cascade cannot inflate into
   * permanent capacity loss. Kept separate from `disruption` so the UI can show
   * "your own incident" and "someone else's failure" as different things.
   */
  dependencyDisruption: number;
  /** Permanent capacity bonus from infrastructure upgrades. */
  upgradeBonus: number;
  /** 0..1 — redundancy protects against cascade. */
  redundancy: number;
  /** Rolling service-quality score 0..100, smoothed for UI trend lines. */
  serviceQuality: number;
  /** Recent history of serviceQuality for sparklines (newest last, capped). */
  trend: number[];
}

export interface DistrictState {
  id: DistrictId;
  trust: number;
  /** 0..100 aggregate crime pressure. */
  crimePressure: number;
  /** 0..100 visible disorder (distinct from lawful protest). */
  disorder: number;
  /** 0..100 unresolved grievance backlog driving protest likelihood. */
  grievance: number;
  /** 0..1 share of the police patrol pool assigned here. */
  patrolShare: number;
  /** Derived 0..100 patrol coverage in this district. */
  patrolCoverage: number;
  /** Per-system service level 0..100 as experienced locally. */
  service: Record<SystemId, number>;
  /** Physical, visible conditions. */
  outage: number;
  flooding: number;
  leak: number;
  waste: number;
  pollution: number;
  /** 0..100 — failed street lighting creates criminal opportunity. */
  darkness: number;
  congestion: number;
  hospitalPressure: number;
  commercialActivity: number;
  unemployment: number;
  /** Live vulnerability multipliers (seed values, mutated by consequences). */
  vulnerabilities: Record<string, number>;
}

/* ------------------------------------------------------------------ *
 * Buildings
 * ------------------------------------------------------------------ */

export type BuildingVisualState =
  | 'normal'
  | 'stressed'
  | 'offline'
  | 'damaged'
  | 'repairing'
  | 'upgraded';

export interface BuildingState {
  id: string;
  district: DistrictId;
  condition: number;
  staffing: number;
  capacity: number;
  /** Set while the building is the target of an incident. */
  incidentIds: string[];
  visual: BuildingVisualState;
  powered: boolean;
  /** Remaining minutes of backup power, for buildings with a generator. */
  backupMinutes: number;
  upgrades: string[];
}

/* ------------------------------------------------------------------ *
 * World / governance
 * ------------------------------------------------------------------ */

export interface WorldState {
  population: number;
  treasury: number;
  emergencyReserve: number;
  debt: number;
  dailyRevenue: number;
  dailyOperatingCost: number;
  publicTrust: number;
  approval: number;
  councilSupport: number;
  transparency: number;
  civilLiberties: number;
  institutionalIntegrity: number;
  corruptionExposure: number;
  civilServiceMorale: number;
  communicationCredibility: number;
  grievanceBacklog: number;
  inequality: number;
  environment: number;
  unemployment: number;
  businessConfidence: number;
  /** Interest rate applied to debt, in percent per in-game year. */
  interestRate: number;
}

/* ------------------------------------------------------------------ *
 * Law and order
 * ------------------------------------------------------------------ */

export interface Investigation {
  id: string;
  kind: 'crime' | 'misconduct' | 'corruption' | 'organised' | 'cyber';
  label: string;
  incidentId?: string;
  districtId?: DistrictId;
  progress: number;
  /** Progress per evaluation tick, derived from detective capacity. */
  rate: number;
  independent: boolean;
  startedTick: number;
  /** Set once complete. */
  outcome?: 'substantiated' | 'unsubstantiated' | 'inconclusive';
}

export interface EmergencyPower {
  id: string;
  label: string;
  districtId: DistrictId | 'citywide';
  startedTick: number;
  expiresTick: number;
  libertyCostPerDay: number;
}

export interface LawOrderState {
  officers: number;
  detectiveCapacity: number;
  communityRelations: number;
  training: number;
  fatigue: number;
  misconductRisk: number;
  organisedCrimeInfluence: number;
  cyberReadiness: number;
  detentionCapacity: number;
  detentionUsed: number;
  publicOrderPressure: number;
  /** 0..100 — how willing the public is to report crime. */
  reportingRate: number;
  clearanceRate: number;
  investigations: Investigation[];
  emergencyPowers: EmergencyPower[];
  /** Rolling counters for the tenure report. */
  crimesReported: number;
  crimesCleared: number;
  protestsHeld: number;
  protestsEscalated: number;
  misconductSubstantiated: number;
  corruptionSubstantiated: number;
}

/* ------------------------------------------------------------------ *
 * Weather / environment
 * ------------------------------------------------------------------ */

export interface WeatherState {
  current: Weather;
  /** Sim tick at which the current condition ends. */
  untilTick: number;
  intensity: number;
  /** Reservoir level 0..100. */
  reservoir: number;
  /** Accumulated rainfall pressure driving flood risk. */
  rainfallLoad: number;
  temperature: number;
  forecast: Weather;
}

/* ------------------------------------------------------------------ *
 * Incidents
 * ------------------------------------------------------------------ */

export type IncidentTargetKind = 'building' | 'road' | 'network' | 'district';

export interface IncidentTarget {
  kind: IncidentTargetKind;
  districtId: DistrictId;
  buildingId?: string;
  roadEdgeId?: string;
  label: string;
}

export interface AppliedResponse {
  actionId: string;
  actionName: string;
  tick: number;
  cost: number;
  outcome: 'pending' | 'resolved' | 'reduced' | 'no_effect';
}

export interface Incident {
  id: string;
  templateId: string;
  name: string;
  category: IncidentCategory;
  primarySystem: SystemId;
  severity: Severity;
  target: IncidentTarget;
  startTick: number;
  /** Tick at which severity increases if unaddressed. */
  escalateAtTick: number;
  /** Set when the incident finishes; retained in history. */
  resolvedTick?: number;
  resolution?: 'resolved' | 'stabilised' | 'burned_out' | 'transformed' | 'expired';
  /** Diagnostic confidence 0..1 — low confidence shows an uncertainty label. */
  confidence: number
  ;
  /** Whether this appeared as an early warning (preventable cheaply). */
  earlyWarning: boolean;
  responses: AppliedResponse[];
  /** Accumulated suppression 0..1 from partial responses. */
  containment: number;
  /** True once the incident stops escalating. */
  stabilised: boolean;
  knownFacts: string[];
  suspectedCauses: string[];
  affectedSystems: SystemId[];
  downstreamRisks: string[];
  /** Money committed so far. */
  spend: number;
  /** For protest-type incidents. */
  crowd?: {
    size: number;
    mood: 'peaceful' | 'tense' | 'disorderly';
    /** 0..1 probability pressure toward escalation. */
    escalationPressure: number;
    negotiated: boolean;
    policePosture: 'absent' | 'liaison' | 'contained' | 'forceful';
  };
  /** Visual manifestation key consumed by the 3D scene. */
  visual: string;
  tags: string[];
}

/* ------------------------------------------------------------------ *
 * Effects DSL — how content changes the world
 * ------------------------------------------------------------------ */

export type SystemField =
  | 'condition'
  | 'baseCapacity'
  | 'coverage'
  | 'staffing'
  | 'reserve'
  | 'maintenanceBacklog'
  | 'demand'
  | 'disruption'
  | 'redundancy'
  | 'upgradeBonus';

export type WorldField = keyof Omit<WorldState, 'population'>;

export type DistrictField =
  | 'trust'
  | 'crimePressure'
  | 'disorder'
  | 'grievance'
  | 'outage'
  | 'flooding'
  | 'leak'
  | 'waste'
  | 'pollution'
  | 'darkness'
  | 'congestion'
  | 'hospitalPressure'
  | 'commercialActivity'
  | 'unemployment';

export type LawField =
  | 'officers'
  | 'detectiveCapacity'
  | 'communityRelations'
  | 'training'
  | 'fatigue'
  | 'misconductRisk'
  | 'organisedCrimeInfluence'
  | 'cyberReadiness'
  | 'detentionCapacity'
  | 'publicOrderPressure'
  | 'clearanceRate';

/** Target selector for district-scoped effects. */
export type DistrictScope = DistrictId | 'target' | 'all' | 'worst';

export type Effect =
  | { t: 'system'; id: SystemId | 'primary'; field: SystemField; delta: number }
  | { t: 'district'; scope: DistrictScope; field: DistrictField; delta: number }
  | { t: 'world'; field: WorldField; delta: number }
  | { t: 'law'; field: LawField; delta: number }
  | { t: 'money'; amount: number; source?: 'treasury' | 'reserve' }
  | { t: 'building'; scope: 'target'; field: 'condition' | 'staffing' | 'capacity'; delta: number }
  | { t: 'buildingVisual'; scope: 'target'; visual: BuildingVisualState; minutes: number }
  | { t: 'riskMod'; templateId?: string; category?: IncidentCategory; mul: number; minutes: number }
  | { t: 'vulnerability'; scope: DistrictScope; key: string; mul: number; minutes: number }
  | { t: 'flag'; id: string; minutes: number }
  | { t: 'investigate'; kind: Investigation['kind']; independent: boolean; label: string }
  | { t: 'emergencyPower'; id: string; label: string; minutes: number; libertyCostPerDay: number; scope: 'target' | 'citywide' }
  | { t: 'containment'; amount: number }
  | { t: 'severity'; delta: number }
  | { t: 'crowd'; field: 'size' | 'escalationPressure'; delta: number }
  | { t: 'crowdPosture'; posture: NonNullable<Incident['crowd']>['policePosture'] }
  | { t: 'negotiated' }
  | { t: 'resolve'; chance: number }
  | { t: 'dispatch'; kind: DispatchKind; count: number };

/* ------------------------------------------------------------------ *
 * Work orders, policies, risk modifiers
 * ------------------------------------------------------------------ */

export interface WorkOrder {
  id: string;
  actionId: string;
  label: string;
  incidentId?: string;
  districtId?: DistrictId;
  buildingId?: string;
  startTick: number;
  /** Tick at which effects apply. */
  completeTick: number;
  cost: number;
  staffUse: number;
  /** Effects deferred until completion. */
  effects: Effect[];
  systems: SystemId[];
  kind: ActionClass;
  cancelled?: boolean;
}

export interface PolicyState {
  id: string;
  name: string;
  enactedTick: number;
  /** Recurring daily cost while active. */
  dailyCost: number;
  effects: Effect[];
  /** Continuous per-day effects re-applied each in-game day. */
  upkeepEffects: Effect[];
}

export interface RiskMod {
  id: string;
  templateId?: string;
  category?: IncidentCategory;
  mul: number;
  expiresTick: number;
  source: string;
}

export interface VulnerabilityMod {
  id: string;
  districtId: DistrictId;
  key: string;
  mul: number;
  expiresTick: number;
}

/* ------------------------------------------------------------------ *
 * Dispatch (visible emergency response)
 * ------------------------------------------------------------------ */

export type DispatchKind = 'ambulance' | 'fire_engine' | 'police' | 'repair_van' | 'water_tanker' | 'waste_truck';

export interface DispatchUnit {
  id: string;
  kind: DispatchKind;
  /** Road node the unit departs from. */
  fromNode: string;
  toNode: string;
  districtId: DistrictId;
  incidentId?: string;
  startTick: number;
  /** Sim minutes the trip will take, including congestion delay. */
  travelMinutes: number;
  arriveTick: number;
  /** Set true once it has arrived and is on scene. */
  onScene: boolean;
  /** Tick the unit returns to base and is freed. */
  releaseTick: number;
}

/* ------------------------------------------------------------------ *
 * Citizens (representative agents)
 * ------------------------------------------------------------------ */

export type CitizenActivity =
  | 'commuting'
  | 'working'
  | 'home'
  | 'leisure'
  | 'waiting_transit'
  | 'protesting'
  | 'evacuating'
  | 'queuing_hospital'
  | 'complaining';

export interface CitizenAgent {
  id: string;
  home: DistrictId;
  work: DistrictId;
  activity: CitizenActivity;
  mood: number;
  /** Road node the agent is walking between (visual hint only). */
  nodeA: string;
  nodeB: string;
  /** Deterministic phase offset so agents do not move in lockstep. */
  phase: number;
  affectedBy: string[];
}

/* ------------------------------------------------------------------ *
 * Budget
 * ------------------------------------------------------------------ */

export interface BudgetState {
  /** Per-system daily operating allocation multiplier, 0.6..1.4. */
  allocation: Record<SystemId, number>;
  /** Daily preventive-maintenance spend in MC. */
  maintenanceSpend: number;
  /** Ledger of the last 7 in-game days. */
  ledger: DayLedger[];
  /** Committed spend already scheduled (work orders + policies). */
  committed: number;
  taxModifier: number;
  serviceFeeModifier: number;
}

export interface DayLedger {
  day: number;
  revenue: number;
  operating: number;
  debtService: number;
  policies: number;
  workOrders: number;
  emergency: number;
  net: number;
  closing: number;
}

/* ------------------------------------------------------------------ *
 * History / log
 * ------------------------------------------------------------------ */

export interface HistoryEntry {
  tick: number;
  incidentId: string;
  templateId: string;
  name: string;
  category: IncidentCategory;
  districtId: DistrictId;
  peakSeverity: Severity;
  detectedTick: number;
  resolvedTick?: number;
  resolution?: Incident['resolution'];
  actions: { actionId: string; name: string; tick: number; cost: number }[];
  spend: number;
  persistentEffects: string[];
}

export type LogKind =
  | 'incident'
  | 'escalation'
  | 'resolution'
  | 'action'
  | 'policy'
  | 'budget'
  | 'weather'
  | 'law'
  | 'governance'
  | 'system'
  | 'milestone';

export interface LogEntry {
  id: string;
  tick: number;
  kind: LogKind;
  text: string
  ;
  districtId?: DistrictId;
  severity?: Severity;
}

/* ------------------------------------------------------------------ *
 * Metrics / report
 * ------------------------------------------------------------------ */

export type MetricId =
  | 'infrastructureReliability'
  | 'financialStability'
  | 'publicSafety'
  | 'publicHealth'
  | 'mobility'
  | 'environmentalQuality'
  | 'economicVitality'
  | 'publicTrust'
  | 'civilLiberties'
  | 'institutionalIntegrity'
  | 'inequality'
  | 'resilience';

export interface StatsState {
  incidentsDetected: number;
  incidentsResolved: number;
  incidentsEscalated: number;
  incidentsPrevented: number;
  cascadesTriggered: number;
  cascadesPrevented: number;
  emergencyPowersUsed: number;
  totalSpend: number;
  emergencySpend: number;
  maintenanceSpend: number;
  peakDebt: number;
  daysInsolvent: number;
  /** Metric history sampled once per in-game day for the tenure report. */
  metricHistory: { day: number; values: Record<MetricId, number> }[];
}

export interface EndState {
  reason:
    | 'retired'
    | 'term_complete'
    | 'insolvency'
    | 'institutional_collapse'
    | 'service_collapse'
    | 'removed_from_office';
  tick: number;
  headline: string;
}

/* ------------------------------------------------------------------ *
 * Simulation state
 * ------------------------------------------------------------------ */

export type SimSpeed = 0 | 1 | 2 | 4;

export interface SimState {
  schemaVersion: number;
  tick: number;
  seed: number;
  rng: RngState;
  mode: GameModeId;
  difficulty: DifficultyId;
  speed: SimSpeed;
  /** Monotonic counter used to mint deterministic entity ids. */
  nextId: number;
  systems: Record<SystemId, SystemState>;
  districts: Record<DistrictId, DistrictState>;
  buildings: Record<string, BuildingState>;
  world: WorldState;
  law: LawOrderState;
  weather: WeatherState;
  incidents: Incident[];
  cooldowns: Record<string, number>;
  riskMods: RiskMod[];
  vulnerabilityMods: VulnerabilityMod[];
  workOrders: WorkOrder[];
  policies: Record<string, PolicyState>;
  budget: BudgetState;
  dispatch: DispatchUnit[];
  citizens: CitizenAgent[];
  flags: Record<string, number>;
  history: HistoryEntry[];
  log: LogEntry[];
  metrics: Record<MetricId, number>;
  stats: StatsState;
  /** Ticks remaining in bounded modes; undefined in endless. */
  termEndTick?: number;
  end?: EndState;
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

export type Command =
  | { t: 'setSpeed'; speed: SimSpeed }
  | { t: 'executeAction'; actionId: string; incidentId?: string; districtId?: DistrictId; buildingId?: string }
  | { t: 'cancelWorkOrder'; workOrderId: string }
  | { t: 'enactPolicy'; policyId: string }
  | { t: 'repealPolicy'; policyId: string }
  | { t: 'setAllocation'; systemId: SystemId; value: number }
  | { t: 'setMaintenanceSpend'; value: number }
  | { t: 'setPatrolShare'; districtId: DistrictId; value: number }
  | { t: 'retire' }
  | { t: 'dismissIncident'; incidentId: string };

export interface CommandResult {
  ok: boolean;
  reason?: string;
  /** Human-readable confirmation for the log/UI. */
  message?: string;
}
