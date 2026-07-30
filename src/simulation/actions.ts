/**
 * Action resolution.
 *
 * An action is validated, charged, and either applied immediately or turned into
 * a work order that completes later. Effects are declarative data, so the same
 * code path handles a repair crew, a curfew and a twenty-day infrastructure
 * upgrade.
 */
import type { CompiledAction, GameContent } from '@/data/loaders';
import type { Requirement } from '@/data/content/action-content';
import type {
  Command,
  CommandResult,
  DistrictId,
  Effect,
  Incident,
  SimState,
  SystemId,
  WorkOrder,
} from './types';
import { mintId } from './state';
import { applyEffects, hasFlag } from './effects';
import { chance } from './prng';
import { clamp, round } from './util';
import { dispatchUnits, inUse, FLEET_SIZE } from './dispatch';
import { labelFor, resolveIncident, severityIndex, targetNodeFor } from './incidents';

/* ------------------------------------------------------------------ *
 * Availability
 * ------------------------------------------------------------------ */

export interface Availability {
  available: boolean;
  /** Human-readable reason when unavailable. */
  reason?: string;
}

/** Crew capacity per department, derived from staffing. */
export function crewCapacity(state: SimState, systemId: SystemId): number {
  const s = state.systems[systemId];
  if (!s) return 0;
  return Math.max(1, Math.round(2 + s.staffing / 22));
}

export function crewsInUse(state: SimState, systemId: SystemId): number {
  return state.workOrders
    .filter((o) => !o.cancelled && o.completeTick > state.tick && o.systems.includes(systemId))
    .reduce((sum, o) => sum + o.staffUse, 0);
}

function requirementMessage(
  state: SimState,
  r: Requirement,
  content: GameContent,
  /** Emergency actions may draw on the reserve, so they count it as funds. */
  mayUseReserve = false,
): string | null {
  switch (r.t) {
    case 'treasury': {
      const funds = state.world.treasury + (mayUseReserve ? state.world.emergencyReserve : 0);
      return funds >= r.min
        ? null
        : `Needs ${r.min} MC available (have ${Math.floor(funds)}).`;
    }
    case 'reserve':
      return state.world.emergencyReserve >= r.min
        ? null
        : `Needs ${r.min} MC of emergency reserve.`;
    case 'systemCondition': {
      const s = state.systems[r.id];
      if (!s) return 'Unknown system.';
      const name = content.systemById[r.id]?.name ?? r.id;
      if (r.min !== undefined && s.condition < r.min) return `${name} is too degraded for this.`;
      if (r.max !== undefined && s.condition > r.max) return `${name} does not need this yet.`;
      return null;
    }
    case 'systemStaffing': {
      const s = state.systems[r.id];
      const name = content.systemById[r.id]?.name ?? r.id;
      return s && s.staffing >= r.min ? null : `${name} does not have the staff.`;
    }
    case 'law': {
      const v = state.law[r.field];
      if (r.min !== undefined && v < r.min) return `Police ${r.field} is too low.`;
      if (r.max !== undefined && v > r.max) return `Police ${r.field} is already high enough.`;
      return null;
    }
    case 'flag':
      return hasFlag(state, r.id) ? null : 'Preconditions are not in place.';
    case 'notFlag':
      return hasFlag(state, r.id) ? 'Already in effect.' : null;
    case 'policyActive':
      return state.policies[r.id] ? null : 'Requires a policy that is not enacted.';
    case 'policyInactive':
      return state.policies[r.id] ? 'That policy is already enacted.' : null;
    case 'severityAtLeast':
      return null; // Checked against the incident in `actionAvailability`.
    case 'councilSupport':
      return state.world.councilSupport >= r.min
        ? null
        : `The council will not authorise this (support ${Math.round(state.world.councilSupport)}, needs ${r.min}).`;
    case 'incidentTag':
      return null; // Checked against the incident.
    case 'trust':
      if (r.min !== undefined && state.world.publicTrust < r.min) return 'Public trust is too low.';
      if (r.max !== undefined && state.world.publicTrust > r.max) return 'Not needed at this trust level.';
      return null;
    default:
      return null;
  }
}

export function actionAvailability(
  state: SimState,
  content: GameContent,
  action: CompiledAction,
  incident?: Incident,
  districtId?: DistrictId,
  buildingId?: string,
): Availability {
  const c = action.content;

  // Cost: emergency actions may draw on the reserve when the treasury is short.
  const fromReserve = action.class === 'emergency';
  const availableFunds =
    state.world.treasury + (fromReserve ? state.world.emergencyReserve : 0);
  if (action.cost > availableFunds) {
    return {
      available: false,
      reason: `Costs ${action.cost} MC; only ${Math.floor(availableFunds)} MC available${
        fromReserve ? ' including the reserve' : ''
      }.`,
    };
  }

  for (const r of c.requires ?? []) {
    const msg = requirementMessage(state, r, content, fromReserve);
    if (msg) return { available: false, reason: msg };
    if (r.t === 'severityAtLeast' && incident) {
      if (severityIndex(incident.severity) < severityIndex(r.severity)) {
        return { available: false, reason: `Only available once the incident is ${r.severity}.` };
      }
    }
    if (r.t === 'incidentTag' && incident && !incident.tags.includes(r.tag)) {
      return { available: false, reason: 'Not applicable to this incident.' };
    }
  }

  if (c.forTags && c.forTags.length > 0) {
    if (!incident || !c.forTags.some((t) => incident.tags.includes(t))) {
      return { available: false, reason: 'Not applicable to this incident.' };
    }
  }

  // Standing policies toggle rather than repeat.
  if (c.policy && state.policies[action.id]) {
    return { available: false, reason: 'Already enacted. Repeal it from the policy screen.' };
  }

  // One-time upgrades: per target where there is one, otherwise citywide.
  if (c.oncePerTarget) {
    const key = upgradeKey(action.id, incident, districtId, buildingId);
    if (state.flags[key] !== undefined) {
      return { available: false, reason: 'Already completed for this target.' };
    }
    if (state.workOrders.some((o) => !o.cancelled && o.actionId === action.id && upgradeKeyForOrder(o) === key)) {
      return { available: false, reason: 'Already in progress for this target.' };
    }
  }

  // Cooldown.
  const cooldownKey = `cooldown:${action.id}`;
  if (hasFlag(state, cooldownKey)) {
    const remaining = (state.flags[cooldownKey] ?? state.tick) - state.tick;
    return { available: false, reason: `On cooldown for another ${Math.ceil(remaining / 60)}h.` };
  }

  // Crew availability.
  if (action.staffUse > 0) {
    const dept = c.department;
    const capacity = crewCapacity(state, dept);
    const used = crewsInUse(state, dept);
    if (used + action.staffUse > capacity) {
      return {
        available: false,
        reason: `No ${content.systemById[dept]?.name ?? dept} crews free (${used}/${capacity} committed).`,
      };
    }
  }

  // Dispatch capacity, so a request for four engines when three exist is honest.
  for (const e of c.effects) {
    if (e.t === 'dispatch') {
      const free = FLEET_SIZE[e.kind] - inUse(state, e.kind);
      if (free <= 0) {
        return { available: false, reason: `Every ${e.kind.replace('_', ' ')} is already committed.` };
      }
    }
  }

  // Standalone actions that need a district must have one.
  if (!incident && c.needsDistrict && !districtId) {
    return { available: false, reason: 'Select a district first.' };
  }

  return { available: true };
}

function upgradeKey(
  actionId: string,
  incident?: Incident,
  districtId?: DistrictId,
  buildingId?: string,
): string {
  const target =
    buildingId ?? incident?.target.buildingId ?? districtId ?? incident?.target.districtId ?? 'city';
  return `upgrade:${actionId}:${target}`;
}

function upgradeKeyForOrder(o: WorkOrder): string {
  const target = o.buildingId ?? o.districtId ?? 'city';
  return `upgrade:${o.actionId}:${target}`;
}

/* ------------------------------------------------------------------ *
 * Execution
 * ------------------------------------------------------------------ */

export interface ExecutionOutcome extends CommandResult {
  workOrderId?: string;
  resolved?: boolean;
  notes?: string[];
}

export function executeAction(
  state: SimState,
  content: GameContent,
  cmd: Extract<Command, { t: 'executeAction' }>,
): ExecutionOutcome {
  const action = content.actionById[cmd.actionId];
  if (!action) return { ok: false, reason: `Unknown action "${cmd.actionId}".` };

  const incident = cmd.incidentId
    ? state.incidents.find((i) => i.id === cmd.incidentId && i.resolvedTick === undefined)
    : undefined;
  if (cmd.incidentId && !incident) return { ok: false, reason: 'That incident is no longer active.' };

  const districtId = cmd.districtId ?? incident?.target.districtId;
  const buildingId = cmd.buildingId ?? incident?.target.buildingId;

  const availability = actionAvailability(state, content, action, incident, districtId, buildingId);
  if (!availability.available) return { ok: false, reason: availability.reason };

  const c = action.content;

  /* ---- charge ---- */
  let cost = action.cost;
  // Emergency procurement carries a premium when the treasury is empty.
  if (action.class === 'emergency' && state.world.treasury < cost) {
    const fromReserve = Math.min(state.world.emergencyReserve, cost - Math.max(0, state.world.treasury));
    state.world.emergencyReserve = round(state.world.emergencyReserve - fromReserve, 2);
    cost -= fromReserve;
  }
  state.world.treasury = round(state.world.treasury - cost, 2);
  state.stats.totalSpend += action.cost;
  if (action.class === 'emergency') state.stats.emergencySpend += action.cost;
  if (incident) incident.spend = round(incident.spend + action.cost, 2);

  /* ---- cooldown ---- */
  if (c.cooldownMinutes) state.flags[`cooldown:${action.id}`] = state.tick + c.cooldownMinutes;

  /* ---- standing policy ---- */
  if (c.policy) {
    state.policies[action.id] = {
      id: action.id,
      name: action.name,
      enactedTick: state.tick,
      dailyCost: c.policy.dailyCost,
      effects: [...c.effects],
      upkeepEffects: [...c.policy.upkeep],
    };
  }

  /* ---- one-time upgrade marker ---- */
  if (c.oncePerTarget) {
    state.flags[upgradeKey(action.id, incident, districtId, buildingId)] = Number.MAX_SAFE_INTEGER;
  }

  const notes: string[] = [];

  /* ---- immediate dispatch (visible before the effects land) ---- */
  const node = incident ? targetNodeFor(incident.target) : districtNode(districtId);
  for (const e of c.effects) {
    if (e.t === 'dispatch') dispatchUnits(state, e.kind, e.count, node, incident?.id);
  }

  /* ---- record the response on the incident ---- */
  if (incident) {
    incident.responses.push({
      actionId: action.id,
      actionName: action.name,
      tick: state.tick,
      cost: action.cost,
      outcome: action.delayMinutes > 0 ? 'pending' : 'reduced',
    });
  }

  /* ---- deferred or immediate ---- */
  if (action.delayMinutes > 0) {
    const order: WorkOrder = {
      id: mintId(state, 'wo'),
      actionId: action.id,
      label: action.name,
      incidentId: incident?.id,
      districtId,
      buildingId,
      startTick: state.tick,
      completeTick: state.tick + action.delayMinutes,
      cost: 0, // Already charged up front.
      staffUse: action.staffUse,
      effects: [...c.effects],
      systems: [...action.systems, c.department],
      kind: action.class,
    };
    state.workOrders.push(order);
    if (buildingId) {
      const b = state.buildings[buildingId];
      if (b && (action.class === 'infrastructure' || action.class === 'immediate')) {
        b.visual = 'repairing';
      }
    }
    return {
      ok: true,
      workOrderId: order.id,
      message: `${action.name} authorised. Work begins now and completes in ${formatDelay(action.delayMinutes)}.`,
      notes,
    };
  }

  /* ---- apply now ---- */
  const scale = 1;
  notes.push(
    ...applyEffects(state, c.effects, {
      incident,
      districtId,
      buildingId,
      scale,
      source: action.name,
    }),
  );
  applyActionSeedImpacts(state, action);

  /* ---- resolution attempt ---- */
  let resolved = false;
  if (incident && c.resolveChance !== undefined) {
    resolved = attemptResolution(state, content, incident, action);
  }
  if (incident && c.containment) {
    incident.containment = round(clamp(incident.containment + c.containment, 0, 1), 3);
  }

  return {
    ok: true,
    resolved,
    message: `${action.name} carried out.`,
    notes,
  };
}

/** The seed file's trust / liberty / integrity impacts. */
function applyActionSeedImpacts(state: SimState, action: CompiledAction): void {
  const w = state.world;
  if (action.trustImpact) w.publicTrust = round(clamp(w.publicTrust + action.trustImpact), 2);
  if (action.civilLibertyImpact) {
    w.civilLiberties = round(clamp(w.civilLiberties + action.civilLibertyImpact), 2);
  }
  if (action.integrityImpact) {
    w.institutionalIntegrity = round(clamp(w.institutionalIntegrity + action.integrityImpact), 2);
  }
}

/**
 * Whether the action resolves the incident. The declared chance is modified by
 * how appropriate the response is: severity, service quality, whether units
 * actually arrived, and — for water-dependent responses — network pressure.
 */
function attemptResolution(
  state: SimState,
  content: GameContent,
  incident: Incident,
  action: CompiledAction,
): boolean {
  const base = action.content.resolveChance ?? 0;
  let p = base;

  // Harder to resolve the further it has escalated.
  p *= [1.25, 1, 0.72, 0.5][severityIndex(incident.severity)] ?? 1;

  // A well-run department resolves things more reliably.
  const dept = state.systems[action.content.department];
  if (dept) p *= clamp(0.7 + dept.serviceQuality / 180, 0.6, 1.3);

  // Firefighting genuinely depends on water pressure.
  if (incident.tags.includes('fire')) {
    const waterPressure = state.districts[incident.target.districtId]?.service.water ?? 60;
    p *= clamp(0.55 + waterPressure / 140, 0.5, 1.15);
  }

  // Responses that need units on scene need the units to have arrived.
  const wantsUnits = action.content.effects.some((e: Effect) => e.t === 'dispatch');
  if (wantsUnits) {
    const arrived = state.dispatch.filter((u) => u.incidentId === incident.id && u.onScene).length;
    p *= arrived > 0 ? 1 : 0.45;
  }

  // Legitimacy improves compliance with evacuation and public-health measures.
  if (incident.tags.includes('evacuation') || incident.tags.includes('outbreak')) {
    p *= clamp(0.65 + state.world.publicTrust / 200, 0.6, 1.25);
  }

  p = clamp(p, 0.03, 0.96);
  const success = chance(state.rng, p);
  const last = incident.responses[incident.responses.length - 1];
  if (last) last.outcome = success ? 'resolved' : 'reduced';
  if (success) resolveIncident(state, content, incident);
  return success;
}

function districtNode(districtId?: DistrictId): string {
  if (!districtId) return 'n3_3';
  const map: Record<DistrictId, string> = {
    civic_centre: 'n3_3',
    old_town: 'n1_3',
    riverside: 'n2_5',
    industrial_belt: 'n4_1',
    university_heights: 'n1_1',
  };
  return map[districtId];
}

function formatDelay(minutes: number): string {
  if (minutes < 60) return `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}

/* ------------------------------------------------------------------ *
 * Work orders
 * ------------------------------------------------------------------ */

export interface WorkOrderEvent {
  order: WorkOrder;
  message: string;
  resolvedIncident?: Incident;
}

/** Complete any work orders whose delay has elapsed. Runs every tick. */
export function advanceWorkOrders(state: SimState, content: GameContent): WorkOrderEvent[] {
  if (state.workOrders.length === 0) return [];
  const events: WorkOrderEvent[] = [];
  const remaining: WorkOrder[] = [];

  for (const order of state.workOrders) {
    if (order.cancelled) continue;
    if (state.tick < order.completeTick) {
      remaining.push(order);
      continue;
    }

    const action = content.actionById[order.actionId];
    const incident = order.incidentId
      ? state.incidents.find((i) => i.id === order.incidentId)
      : undefined;
    const live = incident && incident.resolvedTick === undefined ? incident : undefined;

    applyEffects(state, order.effects, {
      incident: live,
      districtId: order.districtId,
      buildingId: order.buildingId,
      scale: 1,
      source: order.label,
    });
    if (action) applyActionSeedImpacts(state, action);

    if (order.buildingId) {
      const b = state.buildings[order.buildingId];
      if (b) {
        b.visual =
          order.kind === 'infrastructure'
            ? 'upgraded'
            : b.condition < 40
              ? 'damaged'
              : b.incidentIds.length > 0
                ? 'stressed'
                : 'normal';
        if (order.kind === 'infrastructure' && action) b.upgrades.push(action.id);
      }
    }

    let resolvedIncident: Incident | undefined;
    if (live && action?.content.resolveChance !== undefined) {
      if (attemptResolution(state, content, live, action)) resolvedIncident = live;
    }
    if (live && action?.content.containment) {
      live.containment = round(clamp(live.containment + action.content.containment, 0, 1), 3);
    }

    events.push({
      order,
      message: `${order.label} complete${live ? ` — ${labelFor(content, live)}` : ''}.`,
      resolvedIncident,
    });
  }

  state.workOrders = remaining;
  return events;
}

/** Cancel a work order. Half the spend is recovered. */
export function cancelWorkOrder(state: SimState, workOrderId: string): CommandResult {
  const order = state.workOrders.find((o) => o.id === workOrderId);
  if (!order) return { ok: false, reason: 'That work order no longer exists.' };
  if (order.completeTick <= state.tick) return { ok: false, reason: 'It has already completed.' };
  order.cancelled = true;
  state.workOrders = state.workOrders.filter((o) => o.id !== workOrderId);
  if (order.buildingId) {
    const b = state.buildings[order.buildingId];
    if (b && b.visual === 'repairing') b.visual = b.condition < 45 ? 'damaged' : 'stressed';
  }
  // Free the upgrade slot again.
  const key = upgradeKeyForOrder(order);
  if (state.flags[key] === Number.MAX_SAFE_INTEGER) delete state.flags[key];
  return { ok: true, message: `${order.label} cancelled.` };
}

/* ------------------------------------------------------------------ *
 * Policies
 * ------------------------------------------------------------------ */

/** Apply the recurring effects of every active policy. Runs once per in-game day. */
export function applyPolicyUpkeep(state: SimState): void {
  for (const policy of Object.values(state.policies)) {
    applyEffects(state, policy.upkeepEffects, { scale: 1, source: policy.name });
  }
}

export function repealPolicy(state: SimState, content: GameContent, policyId: string): CommandResult {
  const policy = state.policies[policyId];
  if (!policy) return { ok: false, reason: 'That policy is not enacted.' };
  const action = content.actionById[policyId];
  delete state.policies[policyId];
  // Repealing gives back the daily cost but forfeits the accumulated benefit.
  if (action) {
    const reversal: Effect[] = action.content.effects
      .filter((e): e is Extract<Effect, { t: 'world' | 'law' }> => e.t === 'world' || e.t === 'law')
      .map((e) => ({ ...e, delta: -e.delta * 0.5 }));
    applyEffects(state, reversal, { scale: 1, source: `${policy.name} repealed` });
  }
  return { ok: true, message: `${policy.name} repealed.` };
}

/** Actions offered for an incident, with availability reasons attached. */
export interface OfferedAction {
  action: CompiledAction;
  availability: Availability;
}

export function offeredActions(
  state: SimState,
  content: GameContent,
  incident: Incident,
): OfferedAction[] {
  const template = content.templateById[incident.templateId];
  if (!template) return [];
  const out: OfferedAction[] = [];
  for (const id of template.allActionIds) {
    const action = content.actionById[id];
    if (!action) continue;
    out.push({ action, availability: actionAvailability(state, content, action, incident) });
  }
  // Available first, then by class so the dock reads containment -> structural.
  const classOrder: Record<string, number> = {
    immediate: 0,
    administrative: 1,
    policy: 2,
    infrastructure: 3,
    emergency: 4,
  };
  return out.sort((a, b) => {
    if (a.availability.available !== b.availability.available) {
      return a.availability.available ? -1 : 1;
    }
    return (classOrder[a.action.class] ?? 9) - (classOrder[b.action.class] ?? 9);
  });
}

/** Standalone actions for a department panel. */
export function departmentActions(
  state: SimState,
  content: GameContent,
  systemId: SystemId,
  districtId?: DistrictId,
): OfferedAction[] {
  return content.actions
    .filter((a) => a.content.standalone && a.content.department === systemId)
    .map((action) => ({
      action,
      availability: actionAvailability(state, content, action, undefined, districtId),
    }));
}
