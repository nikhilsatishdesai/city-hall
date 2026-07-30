/**
 * The simulation engine.
 *
 * `advance` runs the tick pipeline. It is the only function that moves time, and
 * it contains no rendering, no DOM access and no wall-clock reads — which is
 * what makes the whole thing deterministic and testable.
 *
 * Cadence (all in sim minutes):
 *   every tick   — work orders, dispatch, emergency-power expiry
 *   every 10     — evaluation: demand, systems, districts, law, incidents, metrics
 *   every 30     — incident generation check
 *   every 1440   — budget close, degradation, policy upkeep, forecast
 */
import type { GameContent } from '@/data/loaders';
import type {
  Command,
  CommandResult,
  DistrictId,
  EndState,
  LogEntry,
  LogKind,
  Severity,
  SimState,
  SystemId,
} from './types';
import { DAY_INTERVAL, EVALUATION_INTERVAL, INCIDENT_CHECK_INTERVAL, simDate } from './clock';
import { DISTRICT_IDS, SYSTEM_IDS, mintId } from './state';
import {
  applyDailyDegradation,
  propagateDependencies,
  sampleTrends,
  updateDemand,
  updateDistrictPhysical,
  updateDistrictService,
  updateServiceQuality,
} from './systems';
import {
  accrueCrimeStatistics,
  advanceInvestigations,
  applyInvestigationOutcome,
  recoverCivilLiberties,
  tickEmergencyPowers,
  updateCrimePressure,
  updateGrievance,
  updateOfficerState,
  updatePatrolCoverage,
  updatePublicOrderPressure,
} from './law-order';
import { runDailyLedger, updateEconomy, updateIntegrity, updateTrust } from './economy';
import { updateForecast, updateWeather, WEATHER_LABEL } from './weather';
import {
  generateIncident,
  materialise,
  pruneIncidents,
  resolveIncident,
  updateIncidents,
} from './incidents';
import { advanceWorkOrders, applyPolicyUpkeep, cancelWorkOrder, executeAction, repealPolicy } from './actions';
import { expireModifiers } from './effects';
import { updateDispatch } from './dispatch';
import { updateCitizens } from './citizens';
import { recomputeMetrics, sampleMetricHistory } from './metrics';
import { clamp, mean, round } from './util';
import { EDGES_BY_DISTRICT, ROAD_EDGE_BY_ID } from '@/data/content/city-layout';

/* ------------------------------------------------------------------ *
 * Logging
 * ------------------------------------------------------------------ */

const LOG_CAP = 300;

export function log(
  state: SimState,
  kind: LogKind,
  text: string,
  extra?: { districtId?: DistrictId; severity?: Severity },
): void {
  const entry: LogEntry = {
    id: mintId(state, 'log'),
    tick: state.tick,
    kind,
    text,
    districtId: extra?.districtId,
    severity: extra?.severity,
  };
  state.log.push(entry);
  while (state.log.length > LOG_CAP) state.log.shift();
}

/* ------------------------------------------------------------------ *
 * Commands
 * ------------------------------------------------------------------ */

/**
 * Apply a player command. Commands are validated and either take effect at the
 * current tick or fail with a human-readable reason.
 */
export function applyCommand(
  state: SimState,
  content: GameContent,
  cmd: Command,
): CommandResult {
  if (state.end && cmd.t !== 'setSpeed') {
    return { ok: false, reason: 'This tenure has ended.' };
  }
  switch (cmd.t) {
    case 'setSpeed':
      state.speed = cmd.speed;
      return { ok: true };

    case 'executeAction': {
      const result = executeAction(state, content, cmd);
      if (result.ok) {
        const action = content.actionById[cmd.actionId];
        log(state, 'action', result.message ?? `${action?.name ?? cmd.actionId} authorised.`, {
          districtId: cmd.districtId,
        });
        for (const note of result.notes ?? []) log(state, 'governance', note);
        if (result.resolved) {
          const inc = state.incidents.find((i) => i.id === cmd.incidentId);
          if (inc) log(state, 'resolution', `${inc.name} resolved.`, { districtId: inc.target.districtId });
        }
        if (action?.content.policy) {
          log(state, 'policy', `${action.name} enacted.`);
        }
      }
      return result;
    }

    case 'cancelWorkOrder': {
      const r = cancelWorkOrder(state, cmd.workOrderId);
      if (r.ok && r.message) log(state, 'action', r.message);
      return r;
    }

    case 'enactPolicy':
      return applyCommand(state, content, { t: 'executeAction', actionId: cmd.policyId });

    case 'repealPolicy': {
      const r = repealPolicy(state, content, cmd.policyId);
      if (r.ok && r.message) log(state, 'policy', r.message);
      return r;
    }

    case 'setAllocation': {
      const value = clamp(cmd.value, 0.6, 1.4);
      state.budget.allocation[cmd.systemId] = round(value, 3);
      return { ok: true, message: `${content.systemById[cmd.systemId]?.name} allocation set to ${Math.round(value * 100)}%.` };
    }

    case 'setMaintenanceSpend': {
      const value = Math.max(0, Math.min(40, cmd.value));
      state.budget.maintenanceSpend = round(value, 2);
      return { ok: true, message: `Maintenance programme set to ${value} MC/day.` };
    }

    case 'setPatrolShare': {
      const d = state.districts[cmd.districtId];
      if (!d) return { ok: false, reason: 'Unknown district.' };
      d.patrolShare = round(clamp(cmd.value, 0.02, 0.6), 3);
      return { ok: true };
    }

    case 'retire': {
      state.end = {
        reason: 'retired',
        tick: state.tick,
        headline: 'You stood down and handed over the city.',
      };
      state.speed = 0;
      log(state, 'milestone', 'You retired from office.');
      return { ok: true, message: 'You have retired.' };
    }

    case 'dismissIncident': {
      // Acknowledging an incident does not fix it; it only clears the alert badge.
      state.flags[`ack:${cmd.incidentId}`] = Number.MAX_SAFE_INTEGER;
      return { ok: true };
    }

    default:
      return { ok: false, reason: 'Unknown command.' };
  }
}

/* ------------------------------------------------------------------ *
 * End conditions
 * ------------------------------------------------------------------ */

function checkEndConditions(state: SimState, content: GameContent): void {
  if (state.end) return;
  const w = state.world;

  // Bounded term.
  if (state.termEndTick !== undefined && state.tick >= state.termEndTick) {
    state.end = {
      reason: 'term_complete',
      tick: state.tick,
      headline: 'Your four-year term has ended.',
    };
    state.speed = 0;
    log(state, 'milestone', 'Four-year term complete. The tenure report is ready.');
    return;
  }

  // Hard failure requires a sustained state, not one bad day.
  if (state.stats.daysInsolvent >= 21) {
    state.end = {
      reason: 'insolvency',
      tick: state.tick,
      headline: 'The city has been placed under external financial administration.',
    };
  } else if (w.institutionalIntegrity <= 8 && w.councilSupport <= 10) {
    state.end = {
      reason: 'institutional_collapse',
      tick: state.tick,
      headline: 'Institutional collapse. The administration can no longer govern.',
    };
  } else if (
    mean(SYSTEM_IDS.map((id) => state.systems[id]!.serviceQuality)) <= 14 &&
    state.stats.daysInsolvent >= 5
  ) {
    state.end = {
      reason: 'service_collapse',
      tick: state.tick,
      headline: 'Citywide service failure. Regional government has intervened.',
    };
  } else if (w.publicTrust <= 8 && w.councilSupport <= 8) {
    state.end = {
      reason: 'removed_from_office',
      tick: state.tick,
      headline: 'A no-confidence vote has removed you from office.',
    };
  }

  if (state.end) {
    state.speed = 0;
    log(state, 'milestone', state.end.headline);
  }
  void content;
}

/* ------------------------------------------------------------------ *
 * The tick pipeline
 * ------------------------------------------------------------------ */

/** Run exactly one simulation minute. Mutates `state`. */
export function tick(state: SimState, content: GameContent): void {
  if (state.end) return;
  state.tick += 1;

  const date = simDate(state.tick, content.meta.simulationStart);
  const diff = content.difficultyById[state.difficulty] ?? content.difficultyById['standard']!;

  /* ---- every tick ---- */
  updateDispatch(state);
  for (const event of advanceWorkOrders(state, content)) {
    log(state, 'action', event.message, { districtId: event.order.districtId });
    if (event.resolvedIncident) {
      log(state, 'resolution', `${event.resolvedIncident.name} resolved.`, {
        districtId: event.resolvedIncident.target.districtId,
      });
    }
  }

  /* ---- evaluation tick ---- */
  if (state.tick % EVALUATION_INTERVAL === 0) {
    const disasterFrequency =
      state.riskMods.find((m) => m.id === 'custom_disaster_frequency')?.mul ?? 1;
    const weatherChange = updateWeather(state, disasterFrequency);
    if (weatherChange) {
      log(state, 'weather', `Weather turning: ${WEATHER_LABEL[weatherChange].toLowerCase()}.`);
    }

    updateDemand(state, content, date.hour);
    propagateDependencies(state, content);
    updateServiceQuality(state);
    updateDistrictService(state, content);
    updateDistrictPhysical(state, content);

    updatePatrolCoverage(state);
    updateCrimePressure(state, content);
    updateGrievance(state, content);
    updatePublicOrderPressure(state);
    updateOfficerState(state);
    accrueCrimeStatistics(state);

    for (const message of tickEmergencyPowers(state)) log(state, 'law', message);
    recoverCivilLiberties(state);

    for (const inv of advanceInvestigations(state)) {
      log(state, 'law', applyInvestigationOutcome(state, inv));
      // A substantiated finding can resolve the incident that prompted it.
      if (inv.outcome === 'substantiated' && inv.incidentId) {
        const inc = state.incidents.find((i) => i.id === inv.incidentId && i.resolvedTick === undefined);
        if (inc) {
          const event = resolveIncident(state, content, inc, 'resolved');
          log(state, 'resolution', event.message, { districtId: inc.target.districtId });
        }
      }
    }

    for (const event of updateIncidents(state, content)) {
      const kind: LogKind =
        event.kind === 'escalated' ? 'escalation' : event.kind === 'resolved' ? 'resolution' : 'incident';
      log(state, kind, event.message, {
        districtId: event.incident.target.districtId,
        severity: event.incident.severity,
      });
    }

    updateEconomy(state);
    updateTrust(state);
    updateIntegrity(state);
    updateCitizens(state, date.hour);
    expireModifiers(state);
    recomputeMetrics(state, content);
    pruneIncidents(state);
    checkEndConditions(state, content);
  }

  /* ---- hourly trend sample ---- */
  if (state.tick % 60 === 0) sampleTrends(state);

  /* ---- incident generation ---- */
  if (state.tick % INCIDENT_CHECK_INTERVAL === 0) {
    const spawn = generateIncident(state, content);
    if (spawn) {
      const { incident, factors } = spawn;
      const cause = factors
        .filter((f) => f.mul > 1.08)
        .sort((a, b) => b.mul - a.mul)
        .slice(0, 2)
        .map((f) => f.label.toLowerCase());
      const because = cause.length > 0 ? ` Driven by ${cause.join(' and ')}.` : '';
      log(
        state,
        'incident',
        `${incident.earlyWarning ? 'Early warning: ' : ''}${incident.name} — ${incident.target.label}.${because}`,
        { districtId: incident.target.districtId, severity: incident.severity },
      );
    }
  }

  /* ---- daily close ---- */
  if (state.tick % DAY_INTERVAL === 0) {
    applyPolicyUpkeep(state);
    applyDailyDegradation(state, content);
    const row = runDailyLedger(state, content);
    updateForecast(state);
    sampleMetricHistory(state);
    log(
      state,
      'budget',
      `Day ${row.day} closed: ${row.net >= 0 ? '+' : ''}${row.net.toFixed(1)} MC. Treasury ${row.closing.toFixed(0)} MC.`,
    );
    // Endless mode ramps pressure slowly, as population and expectations grow.
    if (state.mode === 'endless') {
      state.world.population = Math.round(state.world.population * (1 + 0.00035 * diff.incidentRate));
    }
    checkEndConditions(state, content);
  }
}

/**
 * Advance the simulation by a number of whole minutes.
 * Returns the same state object, mutated — callers clone at their own boundary.
 */
export function advance(state: SimState, content: GameContent, minutes: number): SimState {
  const n = Math.max(0, Math.floor(minutes));
  for (let i = 0; i < n; i++) {
    if (state.end) break;
    tick(state, content);
  }
  return state;
}

/** Deep clone of simulation state. Used at the store boundary and by saves. */
export function cloneState(state: SimState): SimState {
  return structuredClone(state);
}

/* ------------------------------------------------------------------ *
 * Crisis Start seeding
 * ------------------------------------------------------------------ */

/**
 * Crisis Start begins with real, interconnected pressure: two live incidents
 * whose linked risks overlap, plus the vulnerabilities that produced them.
 */
export function seedCrisisStart(state: SimState, content: GameContent): void {
  // These two are chosen because their linked risks overlap: a blackout pushes
  // pump failure and signal failure, a burst main pushes road damage and low
  // fire pressure. Neither is scripted; both are ordinary templates.
  const pairs: { templateId: string; districtId: DistrictId; severity: Severity }[] = [
    { templateId: 'local_blackout', districtId: 'industrial_belt', severity: 'active' },
    { templateId: 'major_pipe_burst', districtId: 'old_town', severity: 'active' },
  ];
  for (const p of pairs) {
    const template = content.templateById[p.templateId];
    if (!template) continue;
    const target =
      template.content.targetKind === 'building'
        ? pickBuildingTarget(state, content, template.id, p.districtId)
        : template.content.targetKind === 'road'
          ? pickRoadTarget(content, p.districtId)
          : {
              kind: 'district' as const,
              districtId: p.districtId,
              label: content.districtById[p.districtId]?.name ?? p.districtId,
            };
    if (!target) continue;
    const incident = materialise(state, content, template, target, 1, p.severity);
    log(state, 'incident', `${incident.name} — ${incident.target.label}.`, {
      districtId: incident.target.districtId,
      severity: incident.severity,
    });
  }
  // The vulnerabilities that made this happen are already in place.
  state.systems.electricity.maintenanceBacklog = clamp(state.systems.electricity.maintenanceBacklog + 18);
  state.systems.water.maintenanceBacklog = clamp(state.systems.water.maintenanceBacklog + 14);
  state.law.organisedCrimeInfluence = clamp(state.law.organisedCrimeInfluence + 8);
  for (const id of DISTRICT_IDS) {
    const d = state.districts[id];
    if (d) d.grievance = clamp(d.grievance + 10);
  }
  log(state, 'milestone', 'You have inherited a city already under pressure.');
}

function pickRoadTarget(
  content: GameContent,
  districtId: DistrictId,
): { kind: 'road'; districtId: DistrictId; roadEdgeId: string; label: string } | null {
  const edges = EDGES_BY_DISTRICT[districtId] ?? [];
  const arterial = edges.find((id) => ROAD_EDGE_BY_ID[id]?.arterial) ?? edges[0];
  if (!arterial) return null;
  return {
    kind: 'road',
    districtId,
    roadEdgeId: arterial,
    label: `${content.districtById[districtId]?.name ?? districtId} — arterial route`,
  };
}

function pickBuildingTarget(
  state: SimState,
  content: GameContent,
  templateId: string,
  districtId: DistrictId,
): { kind: 'building'; districtId: DistrictId; buildingId: string; label: string } | null {
  const template = content.templateById[templateId];
  const types = template?.content.targetBuildingTypes;
  const candidates = content.buildings.filter(
    (b) => (!types || types.includes(b.type)) && b.district === districtId,
  );
  const chosen = candidates[0] ?? content.buildings.find((b) => !types || types.includes(b.type));
  if (!chosen) return null;
  void state;
  return { kind: 'building', districtId: chosen.district, buildingId: chosen.id, label: chosen.name };
}

/* ------------------------------------------------------------------ *
 * Read-only helpers used by the UI layer
 * ------------------------------------------------------------------ */

export function activeIncidents(state: SimState) {
  return state.incidents.filter((i) => i.resolvedTick === undefined);
}

export function systemLoad(state: SimState, id: SystemId): number {
  const s = state.systems[id];
  if (!s) return 0;
  return round(s.demand / Math.max(1, s.baseCapacity + s.upgradeBonus), 3);
}

export interface EndSummary {
  end: EndState;
  days: number;
}

export function endSummary(state: SimState): EndSummary | null {
  if (!state.end) return null;
  return { end: state.end, days: Math.floor(state.tick / DAY_INTERVAL) };
}
