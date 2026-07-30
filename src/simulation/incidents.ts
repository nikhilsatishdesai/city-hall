/**
 * The incident engine.
 *
 * Incidents are not drawn from a flat deck. Every check builds the eligible set
 * from live city conditions, scores each candidate from vulnerability, weather,
 * time, cascade modifiers and prior decisions, then makes one seeded weighted
 * draw. Cooldowns and repetition dampening stop the same event recurring.
 */
import type { CompiledIncidentTemplate, GameContent } from '@/data/loaders';
import type { Condition } from '@/data/content/incident-content';
import type {
  DistrictId,
  Incident,
  IncidentTarget,
  SimState,
  Severity,
} from './types';
import { DISTRICT_IDS, mintId } from './state';
import { chance, nextFloat, nextInt, pick, pickWeighted } from './prng';
import { clamp, mean, round } from './util';
import { effectiveCapacity, loadRatio } from './systems';
import { applyEffects, hasFlag, riskModifierFor } from './effects';
import { closeEdge, dispatchUnits } from './dispatch';
import { EDGES_BY_DISTRICT, ROAD_EDGE_BY_ID, BUILDING_GEOMETRY_BY_ID } from '@/data/content/city-layout';
import { EVALUATION_INTERVAL, simDate, timeOfDay } from './clock';

export const SEVERITY_ORDER: readonly Severity[] = ['developing', 'active', 'critical', 'citywide'];

export function severityIndex(s: Severity): number {
  return SEVERITY_ORDER.indexOf(s);
}

/** Intensity multiplier applied to ongoing effects, by severity. */
export const SEVERITY_SCALE: Record<Severity, number> = {
  developing: 0.4,
  active: 1,
  critical: 1.8,
  citywide: 2.6,
};

/**
 * `ongoing` effects are authored as a rate per in-game hour, because that is the
 * unit a designer can reason about ("this adds about 10 congestion an hour").
 * The evaluation tick runs six times an hour, so they are divided down here.
 * Without this the same numbers would apply six times too fast and every active
 * incident would drive its district straight to the bounds.
 */
export const ONGOING_RATE_PER_TICK = EVALUATION_INTERVAL / 60;

/* ------------------------------------------------------------------ *
 * Condition evaluation
 * ------------------------------------------------------------------ */

function evalCondition(
  state: SimState,
  c: Condition,
  districtId: DistrictId | null,
  hour: number,
): boolean {
  switch (c.t) {
    case 'systemCondition': {
      const s = state.systems[c.id];
      if (!s) return false;
      if (c.below !== undefined && s.condition >= c.below) return false;
      if (c.above !== undefined && s.condition <= c.above) return false;
      return true;
    }
    case 'loadRatio': {
      const s = state.systems[c.id];
      if (!s) return false;
      const l = loadRatio(s);
      if (c.above !== undefined && l <= c.above) return false;
      if (c.below !== undefined && l >= c.below) return false;
      return true;
    }
    case 'backlog': {
      const s = state.systems[c.id];
      return !!s && s.maintenanceBacklog > (c.above ?? 0);
    }
    case 'district': {
      // Without a district in scope, satisfy against the worst district so a
      // citywide check still fires where the problem actually is.
      const ids = districtId ? [districtId] : [...DISTRICT_IDS];
      return ids.some((id) => {
        const d = state.districts[id];
        if (!d) return false;
        const v = d[c.field];
        if (c.above !== undefined && v <= c.above) return false;
        if (c.below !== undefined && v >= c.below) return false;
        return true;
      });
    }
    case 'world': {
      const v = state.world[c.field];
      if (typeof v !== 'number') return false;
      if (c.above !== undefined && v <= c.above) return false;
      if (c.below !== undefined && v >= c.below) return false;
      return true;
    }
    case 'law': {
      const v = state.law[c.field];
      if (typeof v !== 'number') return false;
      if (c.above !== undefined && v <= c.above) return false;
      if (c.below !== undefined && v >= c.below) return false;
      return true;
    }
    case 'weather':
      return c.anyOf.includes(state.weather.current);
    case 'flag':
      return hasFlag(state, c.id);
    case 'notFlag':
      return !hasFlag(state, c.id);
    case 'activeCategory':
      return state.incidents.some((i) => i.resolvedTick === undefined && i.category === c.category);
    case 'activeTemplate':
      return state.incidents.some(
        (i) => i.resolvedTick === undefined && i.templateId === c.templateId,
      );
    case 'hour':
      return c.from <= c.to ? hour >= c.from && hour < c.to : hour >= c.from || hour < c.to;
    case 'policyActive':
      return !!state.policies[c.id];
    case 'policyInactive':
      return !state.policies[c.id];
    case 'reservoir': {
      const v = state.weather.reservoir;
      if (c.below !== undefined && v >= c.below) return false;
      if (c.above !== undefined && v <= c.above) return false;
      return true;
    }
    default:
      return true;
  }
}

/* ------------------------------------------------------------------ *
 * Risk scoring
 * ------------------------------------------------------------------ */

export interface RiskFactor {
  label: string;
  mul: number;
}

export interface Candidate {
  template: CompiledIncidentTemplate;
  districtId: DistrictId;
  score: number;
  factors: RiskFactor[];
}

/** Score one template against one district. Returns null when ineligible. */
export function scoreCandidate(
  state: SimState,
  content: GameContent,
  template: CompiledIncidentTemplate,
  districtId: DistrictId,
  hour: number,
): Candidate | null {
  const content_ = template.content;
  if (!template.eligibleDistricts.includes(districtId)) return null;

  for (const c of content_.requires ?? []) {
    if (!evalCondition(state, c, districtId, hour)) return null;
  }
  for (const c of content_.forbids ?? []) {
    if (evalCondition(state, c, districtId, hour)) return null;
  }

  const factors: RiskFactor[] = [];
  let score = template.baseWeight;

  const d = state.districts[districtId];
  const seedDistrict = content.districtById[districtId];
  if (!d || !seedDistrict) return null;
  const primary = state.systems[template.primarySystem];
  if (!primary) return null;

  /* --- seed risk multipliers, driven by live state --- */
  const rm = template.riskMultipliers;
  if (rm['lowCondition'] !== undefined) {
    const severityOfDecay = clamp((78 - primary.condition) / 78, 0, 1);
    if (severityOfDecay > 0.02) {
      const mul = 1 + (rm['lowCondition'] - 1) * severityOfDecay;
      score *= mul;
      factors.push({ label: 'Asset condition', mul: round(mul, 3) });
    }
  }
  if (rm['highLoad'] !== undefined) {
    const excess = clamp((loadRatio(primary) - 0.7) / 0.5, 0, 1.4);
    if (excess > 0.02) {
      const mul = 1 + (rm['highLoad'] - 1) * excess;
      score *= mul;
      factors.push({ label: 'Network load', mul: round(mul, 3) });
    }
  }
  if (rm['lowTrust'] !== undefined) {
    const deficit = clamp((62 - state.world.publicTrust) / 62, 0, 1);
    if (deficit > 0.02) {
      const mul = 1 + (rm['lowTrust'] - 1) * deficit;
      score *= mul;
      factors.push({ label: 'Public trust', mul: round(mul, 3) });
    }
  }
  if (rm['activeDisruption'] !== undefined && primary.disruption > 0.05) {
    const mul = 1 + (rm['activeDisruption'] - 1) * clamp(primary.disruption * 1.4, 0, 1);
    score *= mul;
    factors.push({ label: 'Existing disruption', mul: round(mul, 3) });
  }

  /* --- district vulnerabilities --- */
  for (const key of content_.vulnerabilityKeys ?? []) {
    const v = d.vulnerabilities[key];
    if (v !== undefined && v !== 1) {
      score *= v;
      factors.push({ label: `District ${key} exposure`, mul: round(v, 3) });
    }
  }
  const bias = content_.districtBias?.[districtId];
  if (bias !== undefined && bias !== 1) {
    score *= bias;
    factors.push({ label: `${seedDistrict.name} profile`, mul: round(bias, 3) });
  }

  /* --- weather and time --- */
  const weatherMul = content_.weather?.[state.weather.current];
  if (weatherMul !== undefined && weatherMul !== 1) {
    const scaled = 1 + (weatherMul - 1) * clamp(0.5 + state.weather.intensity * 0.7, 0, 1.3);
    score *= scaled;
    factors.push({ label: 'Weather', mul: round(scaled, 3) });
  }
  const tod = timeOfDay(hour);
  const timeMul =
    tod === 'night'
      ? content_.time?.night
      : tod === 'morning_peak'
        ? content_.time?.morningPeak
        : tod === 'evening_peak'
          ? content_.time?.eveningPeak
          : content_.time?.business;
  if (timeMul !== undefined && timeMul !== 1) {
    score *= timeMul;
    factors.push({ label: 'Time of day', mul: round(timeMul, 3) });
  }

  /* --- cascade modifiers from earlier incidents and player choices --- */
  const mods = riskModifierFor(state, template.id, template.category);
  if (mods.mul !== 1) {
    score *= mods.mul;
    // Collapse many small sources into one readable factor.
    const grouped = new Map<string, number>();
    for (const s of mods.sources) grouped.set(s.source, (grouped.get(s.source) ?? 1) * s.mul);
    for (const [source, mul] of grouped) factors.push({ label: source, mul: round(mul, 3) });
  }

  /* --- repetition dampening --- */
  const recent = state.history.filter(
    (h) => h.templateId === template.id && state.tick - h.detectedTick < 7 * 1440,
  ).length;
  if (recent > 0) {
    const mul = 1 / (1 + recent * 0.55);
    score *= mul;
    factors.push({ label: 'Recently occurred', mul: round(mul, 3) });
  }

  /* --- never run two of the same template at once --- */
  if (state.incidents.some((i) => i.resolvedTick === undefined && i.templateId === template.id)) {
    return null;
  }

  /* --- cooldown --- */
  const cooldownUntil = state.cooldowns[template.id];
  if (cooldownUntil !== undefined && cooldownUntil > state.tick) return null;

  if (score <= 0) return null;
  return { template, districtId, score: round(score, 5), factors };
}

/** Build the full eligible candidate set. Exposed for tests and the risk panel. */
export function buildCandidates(state: SimState, content: GameContent): Candidate[] {
  const date = simDate(state.tick, content.meta.simulationStart);
  const out: Candidate[] = [];
  for (const template of content.templates) {
    for (const districtId of DISTRICT_IDS) {
      const c = scoreCandidate(state, content, template, districtId, date.hour);
      if (c) out.push(c);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Target selection
 * ------------------------------------------------------------------ */

function selectTarget(
  state: SimState,
  content: GameContent,
  template: CompiledIncidentTemplate,
  districtId: DistrictId,
): IncidentTarget | null {
  const kind = template.content.targetKind;
  const districtName = content.districtById[districtId]?.name ?? districtId;

  if (kind === 'building') {
    const types = template.content.targetBuildingTypes;
    let candidates = content.buildings.filter((b) => b.district === districtId);
    if (types && types.length > 0) candidates = candidates.filter((b) => types.includes(b.type));
    if (candidates.length === 0) {
      // Fall back to any district that has a matching building.
      let cityWide = content.buildings;
      if (types && types.length > 0) cityWide = cityWide.filter((b) => types.includes(b.type));
      if (cityWide.length === 0) return null;
      // Prefer the worst-condition candidate; failures find the weakest asset.
      const chosen = pickWeighted(state.rng, cityWide, (b) => {
        const bs = state.buildings[b.id];
        return bs ? 1 + (100 - bs.condition) / 40 : 1;
      });
      if (!chosen) return null;
      return {
        kind: 'building',
        districtId: chosen.district,
        buildingId: chosen.id,
        label: chosen.name,
      };
    }
    const chosen = pickWeighted(state.rng, candidates, (b) => {
      const bs = state.buildings[b.id];
      return bs ? 1 + (100 - bs.condition) / 40 : 1;
    });
    if (!chosen) return null;
    return { kind: 'building', districtId, buildingId: chosen.id, label: chosen.name };
  }

  if (kind === 'road') {
    const edgeIds = EDGES_BY_DISTRICT[districtId] ?? [];
    if (edgeIds.length === 0) return null;
    // Arterials are more consequential and carry more traffic, so weight them up.
    const chosen = pickWeighted(state.rng, edgeIds, (id) => {
      const e = ROAD_EDGE_BY_ID[id];
      return e ? (e.arterial ? 2.2 : 1) + (e.bridge ? 1.4 : 0) : 1;
    });
    if (!chosen) return null;
    const e = ROAD_EDGE_BY_ID[chosen];
    return {
      kind: 'road',
      districtId,
      roadEdgeId: chosen,
      label: e?.bridge ? `${districtName} bridge` : `${districtName} — ${e?.arterial ? 'arterial route' : 'local street'}`,
    };
  }

  if (kind === 'network') {
    return { kind: 'network', districtId, label: `Citywide ${template.primarySystem.replace('_', ' ')} network` };
  }

  return { kind: 'district', districtId, label: districtName };
}

/* ------------------------------------------------------------------ *
 * Generation
 * ------------------------------------------------------------------ */

/** Concurrent-incident ceiling, so the player faces pressure and not noise. */
function incidentBudget(state: SimState, content: GameContent): number {
  const diff = content.difficultyById[state.difficulty] ?? content.difficultyById['standard']!;
  return Math.round(3 + diff.incidentRate * 1.6);
}

export interface SpawnResult {
  incident: Incident;
  factors: RiskFactor[];
}

/**
 * Run one generation check. Called every 30 in-game minutes.
 * Returns the incident that materialised, if any.
 */
export function generateIncident(state: SimState, content: GameContent): SpawnResult | null {
  const active = state.incidents.filter((i) => i.resolvedTick === undefined);
  const budget = incidentBudget(state, content);
  if (active.length >= budget) return null;

  const diff = content.difficultyById[state.difficulty] ?? content.difficultyById['standard']!;
  const candidates = buildCandidates(state, content);
  if (candidates.length === 0) return null;

  // The base hazard rate. Pressure rises when the city is already strained, so a
  // well-run city genuinely gets a quieter run.
  const strain = clamp(
    mean([
      100 - state.systems.electricity.serviceQuality,
      100 - state.systems.water.serviceQuality,
      100 - state.systems.mobility.serviceQuality,
      mean(DISTRICT_IDS.map((d) => state.districts[d]!.crimePressure)),
    ]) / 100,
    0,
    1,
  );
  // Roughly 0.09 to 0.30 per check at Standard, i.e. one every 2-6 in-game hours.
  const hazard = clamp(
    (0.085 + strain * 0.2) * diff.incidentRate * (1 - active.length / (budget + 2)),
    0,
    0.6,
  );
  if (!chance(state.rng, hazard)) return null;

  const chosen = pickWeighted(state.rng, candidates, (c) => c.score);
  if (!chosen) return null;

  const target = selectTarget(state, content, chosen.template, chosen.districtId);
  if (!target) return null;

  const incident = materialise(state, content, chosen.template, target, diff.warningFactor);
  return { incident, factors: chosen.factors };
}

/** Turn a template plus target into a live incident. */
export function materialise(
  state: SimState,
  content: GameContent,
  template: CompiledIncidentTemplate,
  target: IncidentTarget,
  warningFactor = 1,
  forceSeverity?: Severity,
): Incident {
  const c = template.content;
  const earlyWarning =
    forceSeverity === undefined &&
    chance(state.rng, clamp(c.earlyWarningChance * warningFactor, 0, 0.97));

  // An early warning starts one step lower where the template allows it.
  let severity: Severity = forceSeverity ?? template.initialSeverity;
  if (!forceSeverity && !earlyWarning && severity === 'developing') {
    // Missing the warning means it is already affecting people.
    severity = 'active';
  }
  const maxSeverity = c.maxSeverity ?? 'citywide';
  if (severityIndex(severity) > severityIndex(maxSeverity)) severity = maxSeverity;

  const escalationMinutes = Math.round(
    template.escalationMinutes * (earlyWarning ? 1.4 : 1) * (2 - warningFactor > 0 ? 1 : 1),
  );

  const incident: Incident = {
    id: mintId(state, 'inc'),
    templateId: template.id,
    name: template.name,
    category: template.category,
    primarySystem: template.primarySystem,
    severity,
    target,
    startTick: state.tick,
    escalateAtTick: state.tick + escalationMinutes,
    confidence: round(
      clamp(
        0.42 +
          (earlyWarning ? 0.24 : 0) +
          state.systems.governance.serviceQuality / 320 +
          (hasFlag(state, 'inspection_recent') ? 0.12 : 0),
        0.25,
        0.98,
      ),
      2,
    ),
    earlyWarning,
    responses: [],
    containment: 0,
    stabilised: false,
    knownFacts: [...c.knownFacts],
    suspectedCauses: [...c.suspectedCauses],
    affectedSystems: [...c.affectedSystems],
    downstreamRisks: [...template.linkedRisks],
    spend: 0,
    visual: c.visual,
    tags: [...c.tags],
  };

  if (c.crowd) {
    const d = state.districts[target.districtId]!;
    // Crowd size scales with the grievance that produced it.
    const size = Math.round(c.crowd.baseSize * (0.6 + d.grievance / 90));
    incident.crowd = {
      size,
      mood: 'peaceful',
      escalationPressure: round(
        clamp(
          state.law.publicOrderPressure / 240 +
            d.grievance / 300 +
            state.law.misconductRisk / 400 +
            Math.max(0, 60 - state.world.communicationCredibility) / 400,
          0,
          0.6,
        ),
        3,
      ),
      negotiated: false,
      policePosture: 'liaison',
    };
    state.law.protestsHeld += 1;
  }

  state.incidents.push(incident);
  state.cooldowns[template.id] = state.tick + template.cooldownMinutes;
  state.stats.incidentsDetected += 1;

  if (target.buildingId) {
    const b = state.buildings[target.buildingId];
    if (b) b.incidentIds.push(incident.id);
  }

  // Spawn effects, scaled by the starting severity.
  applyEffects(state, c.onSpawn ?? [], {
    incident,
    scale: SEVERITY_SCALE[severity],
    source: template.name,
  });
  // Seed effects from the data file.
  applySeedEffects(state, template, incident);

  // Dispatch requests declared by the template.
  for (const e of c.onSpawn ?? []) {
    if (e.t === 'dispatch') {
      dispatchUnits(state, e.kind, e.count, targetNodeFor(target), incident.id);
    }
  }

  // Road incidents close their edge while they are active.
  if (target.roadEdgeId && (severity === 'critical' || severity === 'citywide' || c.tags.includes('closure'))) {
    closeEdge(state, target.roadEdgeId, 240);
  }

  // Linked risks become raised eligibility, not automatic new incidents.
  raiseLinkedRisks(state, content, template, incident);

  return incident;
}

/**
 * The seed file's flat effects block, applied on spawn.
 *
 * The severity multiplier is capped here. The authored `ongoing`, `onEscalate`
 * and `onBurnOut` effects already scale with severity, so letting the flat seed
 * block scale by the full 2.6x as well compounds the same penalty twice and
 * outruns any plausible repair rate.
 */
function applySeedEffects(
  state: SimState,
  template: CompiledIncidentTemplate,
  incident: Incident,
): void {
  const e = template.effects;
  const scale = Math.min(1.4, SEVERITY_SCALE[incident.severity]) * 0.5;
  const s = state.systems[template.primarySystem];
  if (s) s.condition = round(clamp(s.condition + e.systemCondition * scale), 2);
  state.world.publicTrust = round(clamp(state.world.publicTrust + e.trust * scale), 2);
  if (e.budget !== 0) {
    state.world.treasury = round(state.world.treasury + e.budget * scale, 2);
  }
}

/** Raise the eligibility weight of linked incidents for a limited window. */
export function raiseLinkedRisks(
  state: SimState,
  content: GameContent,
  template: CompiledIncidentTemplate,
  incident: Incident,
): void {
  const diff = content.difficultyById[state.difficulty] ?? content.difficultyById['standard']!;
  const primary = state.systems[template.primarySystem];
  // Redundancy in the affected system absorbs part of the cascade.
  const absorbed = primary ? clamp(1 - primary.redundancy, 0.4, 1) : 1;
  for (const linkedId of template.linkedRisks) {
    const linked = content.templateById[linkedId];
    if (!linked) continue;
    const mul = 1 + (0.85 * diff.cascadeStrength * absorbed);
    state.riskMods.push({
      id: mintId(state, 'rm'),
      templateId: linkedId,
      mul: round(mul, 3),
      expiresTick: state.tick + 1440,
      source: `${incident.name} cascade`,
    });
  }
  if (template.linkedRisks.length > 0) state.stats.cascadesTriggered += 1;
}

/** Road node closest to an incident target, for dispatch. */
export function targetNodeFor(target: IncidentTarget): string {
  if (target.buildingId) {
    return BUILDING_GEOMETRY_BY_ID[target.buildingId]?.entrance ?? 'n3_3';
  }
  if (target.roadEdgeId) {
    return ROAD_EDGE_BY_ID[target.roadEdgeId]?.to ?? 'n3_3';
  }
  // District-level target: use the district's most central node.
  const nodes = EDGES_BY_DISTRICT[target.districtId];
  const first = nodes?.[Math.floor(nodes.length / 2)];
  return first ? (ROAD_EDGE_BY_ID[first]?.from ?? 'n3_3') : 'n3_3';
}

/* ------------------------------------------------------------------ *
 * Escalation and lifecycle
 * ------------------------------------------------------------------ */

export interface LifecycleEvent {
  kind: 'escalated' | 'stabilised' | 'resolved' | 'burned_out' | 'transformed';
  incident: Incident;
  message: string;
  transformedInto?: Incident;
}

/**
 * Advance every live incident: ongoing effects, escalation checks, protest
 * dynamics, and natural burn-out.
 */
export function updateIncidents(state: SimState, content: GameContent): LifecycleEvent[] {
  const events: LifecycleEvent[] = [];

  for (const inc of state.incidents) {
    if (inc.resolvedTick !== undefined) continue;
    const template = content.templateById[inc.templateId];
    if (!template) continue;
    const c = template.content;
    const scale = SEVERITY_SCALE[inc.severity] * (1 - inc.containment * 0.7);

    // Ongoing pressure while the incident runs, converted from per-hour rates.
    if (c.ongoing && c.ongoing.length > 0) {
      applyEffects(state, c.ongoing, {
        incident: inc,
        scale: scale * ONGOING_RATE_PER_TICK,
        source: inc.name,
      });
    }

    // Protest dynamics run before the escalation check so negotiation can land.
    if (inc.crowd) updateCrowd(state, inc);

    // Diagnosis improves with time and governance quality.
    if (inc.confidence < 0.98) {
      inc.confidence = round(
        clamp(inc.confidence + 0.004 * (0.5 + state.systems.governance.serviceQuality / 100), 0, 0.98),
        3,
      );
    }

    if (inc.stabilised) continue;

    if (state.tick >= inc.escalateAtTick) {
      const maxSeverity = c.maxSeverity ?? 'citywide';
      const atCeiling = severityIndex(inc.severity) >= severityIndex(maxSeverity);

      // Containment and the response effort determine whether it escalates.
      const escalationChance = escalationProbability(state, inc);

      if (atCeiling) {
        // Cannot get worse, so it either persists or burns out.
        if (chance(state.rng, 0.45)) {
          events.push(burnOut(state, content, inc));
        } else {
          inc.escalateAtTick = state.tick + Math.round(template.escalationMinutes * 0.8);
        }
      } else if (chance(state.rng, escalationChance)) {
        const next = SEVERITY_ORDER[severityIndex(inc.severity) + 1]!;
        inc.severity = next;
        inc.escalateAtTick = state.tick + Math.round(template.escalationMinutes * 0.85);
        state.stats.incidentsEscalated += 1;
        applyEffects(state, c.onEscalate ?? [], {
          incident: inc,
          scale: SEVERITY_SCALE[next],
          source: `${inc.name} escalation`,
        });
        for (const e of c.onEscalate ?? []) {
          if (e.t === 'dispatch') {
            dispatchUnits(state, e.kind, e.count, targetNodeFor(inc.target), inc.id);
          }
        }
        if (inc.target.roadEdgeId && (next === 'critical' || next === 'citywide')) {
          closeEdge(state, inc.target.roadEdgeId, 360);
        }
        if (inc.target.buildingId) {
          const b = state.buildings[inc.target.buildingId];
          if (b) b.visual = next === 'citywide' || next === 'critical' ? 'damaged' : 'stressed';
        }
        events.push({
          kind: 'escalated',
          incident: inc,
          message: `${inc.name} in ${labelFor(content, inc)} has escalated to ${next}.`,
        });
        // Escalation raises the linked risks again.
        raiseLinkedRisks(state, content, template, inc);
      } else {
        // It held. Give the player another window, and mark it stable if
        // containment is high enough to hold indefinitely.
        if (inc.containment >= 0.75) {
          inc.stabilised = true;
          events.push({
            kind: 'stabilised',
            incident: inc,
            message: `${inc.name} in ${labelFor(content, inc)} has stabilised.`,
          });
        } else {
          inc.escalateAtTick = state.tick + Math.round(template.escalationMinutes * 0.6);
        }
      }
    }
  }

  return events;
}

/**
 * Escalation probability. Explicitly not a fixed roll: containment, response
 * effort, service quality and — for assemblies — communication and police
 * posture all move it.
 */
export function escalationProbability(state: SimState, inc: Incident): number {
  let p = 0.5;
  p -= inc.containment * 0.45;
  p -= inc.responses.length * 0.05;

  const primary = state.systems[inc.primarySystem];
  if (primary) {
    // A healthy system absorbs a shock; a failing one amplifies it.
    p += clamp((60 - primary.serviceQuality) / 200, -0.2, 0.3);
  }

  // Units on scene actively hold the line.
  const onScene = state.dispatch.filter((u) => u.incidentId === inc.id && u.onScene).length;
  p -= Math.min(0.25, onScene * 0.07);

  if (inc.crowd) {
    // A lawful assembly does not escalate on its own. Only real pressure moves it.
    p = inc.crowd.escalationPressure;
    if (inc.crowd.negotiated) p *= 0.35;
    if (inc.crowd.policePosture === 'forceful') p += 0.22;
    if (inc.crowd.policePosture === 'absent') p += 0.08;
    if (inc.crowd.policePosture === 'liaison') p -= 0.08;
    p -= state.law.training / 500;
    p -= state.world.communicationCredibility / 600;
    p += state.law.misconductRisk / 400;
  }

  return clamp(p, 0.02, 0.94);
}

/** Peaceful assembly dynamics. Mood follows conditions, never a schedule. */
function updateCrowd(state: SimState, inc: Incident): void {
  const crowd = inc.crowd;
  if (!crowd) return;
  const d = state.districts[inc.target.districtId];
  if (!d) return;

  // Pressure builds from grievance, misinformation, misconduct and heavy policing;
  // it falls from negotiation, credible communication and trained liaison policing.
  let drift = 0;
  drift += (d.grievance - 40) / 5200;
  drift += (state.law.misconductRisk - 30) / 6400;
  drift += (55 - state.world.communicationCredibility) / 7000;
  drift += crowd.policePosture === 'forceful' ? 0.0055 : 0;
  drift -= crowd.policePosture === 'liaison' ? 0.0016 : 0;
  drift -= crowd.negotiated ? 0.004 : 0;
  drift -= state.law.communityRelations / 26000;

  crowd.escalationPressure = round(clamp(crowd.escalationPressure + drift, 0, 1), 4);
  crowd.mood =
    crowd.escalationPressure > 0.62 ? 'disorderly' : crowd.escalationPressure > 0.34 ? 'tense' : 'peaceful';

  // Crowd size responds to grievance and to how the assembly is being handled.
  const sizeTarget = Math.round(
    (140 + d.grievance * 4.5) * (crowd.negotiated ? 0.7 : 1) * (crowd.policePosture === 'forceful' ? 1.35 : 1),
  );
  crowd.size = Math.round(crowd.size + (sizeTarget - crowd.size) * 0.03);

  // A disorderly crowd raises district disorder — which is a separate condition
  // from the assembly itself, and only rises when the mood actually turns.
  if (crowd.mood === 'disorderly') {
    d.disorder = round(clamp(d.disorder + 0.5), 2);
    if (inc.tags.includes('protest')) {
      state.law.protestsEscalated += 1;
      // Only count once.
      inc.tags = inc.tags.filter((t) => t !== 'protest').concat('protest_counted');
    }
  }
}

/** An incident that runs its course without resolution leaves lasting damage. */
export function burnOut(
  state: SimState,
  content: GameContent,
  inc: Incident,
): LifecycleEvent {
  const template = content.templateById[inc.templateId];
  inc.resolvedTick = state.tick;
  inc.resolution = 'burned_out';
  if (template) {
    applyEffects(state, template.content.onBurnOut ?? [], {
      incident: inc,
      scale: 1,
      source: `${inc.name} consequences`,
    });
  }
  finaliseIncident(state, content, inc);
  return {
    kind: 'burned_out',
    incident: inc,
    message: `${inc.name} in ${labelFor(content, inc)} ran its course. ${
      template?.content.legacy ?? 'Consequences persist.'
    }`,
  };
}

/** Mark an incident resolved and apply its persistent consequences. */
export function resolveIncident(
  state: SimState,
  content: GameContent,
  inc: Incident,
  resolution: NonNullable<Incident['resolution']> = 'resolved',
): LifecycleEvent {
  const template = content.templateById[inc.templateId];
  inc.resolvedTick = state.tick;
  inc.resolution = resolution;
  state.stats.incidentsResolved += 1;
  if (inc.severity === 'developing') state.stats.incidentsPrevented += 1;
  if (template) {
    applyEffects(state, template.content.onResolve ?? [], {
      incident: inc,
      scale: 1,
      source: `${inc.name} resolution`,
    });
  }
  finaliseIncident(state, content, inc);
  return {
    kind: 'resolved',
    incident: inc,
    message:
      inc.severity === 'developing'
        ? `${inc.name} in ${labelFor(content, inc)} was prevented before it took hold.`
        : `${inc.name} in ${labelFor(content, inc)} has been resolved.`,
  };
}

/** Shared clean-up: history entry, building state, road reopening. */
function finaliseIncident(state: SimState, content: GameContent, inc: Incident): void {
  const template = content.templateById[inc.templateId];
  if (inc.target.buildingId) {
    const b = state.buildings[inc.target.buildingId];
    if (b) {
      b.incidentIds = b.incidentIds.filter((id) => id !== inc.id);
      if (b.incidentIds.length === 0) {
        b.visual = b.condition < 40 ? 'damaged' : b.condition < 62 ? 'stressed' : 'normal';
      }
    }
  }
  if (inc.target.roadEdgeId) delete state.flags[`closed:${inc.target.roadEdgeId}`];
  // Release units assigned to the incident.
  for (const u of state.dispatch) {
    if (u.incidentId === inc.id) u.releaseTick = Math.min(u.releaseTick, state.tick + 20);
  }

  const peak = state.history.find((h) => h.incidentId === inc.id);
  const entry = {
    tick: state.tick,
    incidentId: inc.id,
    templateId: inc.templateId,
    name: inc.name,
    category: inc.category,
    districtId: inc.target.districtId,
    peakSeverity: inc.severity,
    detectedTick: inc.startTick,
    resolvedTick: inc.resolvedTick,
    resolution: inc.resolution,
    actions: inc.responses.map((r) => ({
      actionId: r.actionId,
      name: r.actionName,
      tick: r.tick,
      cost: r.cost,
    })),
    spend: round(inc.spend, 2),
    persistentEffects:
      inc.resolution === 'burned_out' && template?.content.legacy ? [template.content.legacy] : [],
  };
  if (peak) Object.assign(peak, entry);
  else state.history.push(entry);
  while (state.history.length > 400) state.history.shift();
}

export function labelFor(content: GameContent, inc: Incident): string {
  return content.districtById[inc.target.districtId]?.name ?? inc.target.districtId;
}

/** Remove long-resolved incidents from the live list. */
export function pruneIncidents(state: SimState): void {
  if (state.incidents.length < 30) return;
  state.incidents = state.incidents.filter(
    (i) => i.resolvedTick === undefined || state.tick - i.resolvedTick < 720,
  );
}

/** Total demand pressure an incident is exerting, for the status strip. */
export function incidentPressure(state: SimState): number {
  let pressure = 0;
  for (const i of state.incidents) {
    if (i.resolvedTick !== undefined) continue;
    pressure += SEVERITY_SCALE[i.severity] * (1 - i.containment * 0.6);
  }
  return round(pressure, 2);
}

/** Effective capacity summary used by tests to prove disruption bites. */
export function systemCapacitySnapshot(state: SimState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, s] of Object.entries(state.systems)) out[id] = round(effectiveCapacity(s), 2);
  return out;
}

/** Escalation deadline in minutes, for the incident queue sort. */
export function minutesToEscalation(state: SimState, inc: Incident): number {
  if (inc.stabilised || inc.resolvedTick !== undefined) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, inc.escalateAtTick - state.tick);
}

/** Sort order for the incident queue: severity first, then time pressure. */
export function sortIncidents(state: SimState, incidents: Incident[]): Incident[] {
  return incidents.slice().sort((a, b) => {
    const sa = severityIndex(a.severity);
    const sb = severityIndex(b.severity);
    if (sa !== sb) return sb - sa;
    return minutesToEscalation(state, a) - minutesToEscalation(state, b);
  });
}

/** Deterministic jitter helper used by protest sizing in tests. */
export function crowdJitter(state: SimState): number {
  return round(nextFloat(state.rng), 4);
}

/** Pick a random district, weighted by population. Used by citywide events. */
export function weightedDistrict(state: SimState, content: GameContent): DistrictId {
  return (
    pickWeighted(state.rng, content.districts, (d) => d.populationShare)?.id ??
    pick(state.rng, DISTRICT_IDS) ??
    'civic_centre'
  );
}

/** Random severity used by the Crisis Start seeding. */
export function crisisSeverity(state: SimState): Severity {
  return nextInt(state.rng, 0, 1) === 0 ? 'active' : 'critical';
}
