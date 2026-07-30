/**
 * Effect application.
 *
 * Content declares what it does as data (`Effect[]`); this module is the only
 * place that mutates state in response. Keeping it in one place means every
 * incident, action and policy shares the same clamping, logging and targeting
 * rules, and a new piece of content cannot invent a new way to break the city.
 */
import type {
  DistrictId,
  Effect,
  Incident,
  Investigation,
  SimState,
  SystemId,
} from './types';
import { DISTRICT_IDS, mintId } from './state';
import { clamp, mean, round } from './util';

/**
 * Lowest nameplate capacity a supply constraint can push a network to. Set well
 * below any seeded value so shortages bite hard, but above zero so the network
 * is always recoverable.
 */
export const BASE_CAPACITY_FLOOR = 24;

export interface EffectContext {
  /** The incident the effect is scoped to, when there is one. */
  incident?: Incident;
  /** Explicit district target for standalone actions. */
  districtId?: DistrictId;
  buildingId?: string;
  /** Scales the magnitude of the effect (severity or intensity ramp). */
  scale?: number;
  /** Human-readable source, recorded on risk modifiers. */
  source: string;
}

/** Resolve the `primary` system alias against the context. */
function resolveSystem(id: SystemId | 'primary', ctx: EffectContext): SystemId | null {
  if (id !== 'primary') return id;
  return ctx.incident?.primarySystem ?? null;
}

/** Resolve a district scope into concrete district ids. */
function resolveDistricts(
  scope: DistrictId | 'target' | 'all' | 'worst',
  state: SimState,
  ctx: EffectContext,
): DistrictId[] {
  if (scope === 'all') return [...DISTRICT_IDS];
  if (scope === 'worst') {
    let worst: DistrictId = DISTRICT_IDS[0]!;
    let worstScore = Infinity;
    for (const id of DISTRICT_IDS) {
      const d = state.districts[id]!;
      const score = mean([d.service.electricity, d.service.water, d.service.mobility, d.trust]);
      if (score < worstScore) {
        worstScore = score;
        worst = id;
      }
    }
    return [worst];
  }
  if (scope === 'target') {
    const target = ctx.incident?.target.districtId ?? ctx.districtId;
    return target ? [target] : [];
  }
  return [scope];
}

/** Apply a list of effects. Returns log lines worth surfacing to the player. */
export function applyEffects(
  state: SimState,
  effects: readonly Effect[],
  ctx: EffectContext,
): string[] {
  const notes: string[] = [];
  const scale = ctx.scale ?? 1;
  for (const e of effects) {
    const note = applyEffect(state, e, ctx, scale);
    if (note) notes.push(note);
  }
  return notes;
}

function applyEffect(
  state: SimState,
  e: Effect,
  ctx: EffectContext,
  scale: number,
): string | null {
  switch (e.t) {
    case 'system': {
      const id = resolveSystem(e.id, ctx);
      if (!id) return null;
      const s = state.systems[id];
      if (!s) return null;
      const delta = e.delta * scale;
      if (e.field === 'disruption') {
        // Capped below 1 so incident disruption alone can never zero a network;
        // dependency disruption is tracked separately and adds on top.
        s.disruption = round(clamp(s.disruption + delta, 0, 0.8), 3);
      } else if (e.field === 'redundancy') {
        s.redundancy = round(clamp(s.redundancy + delta, 0, 0.85), 3);
      } else if (e.field === 'baseCapacity') {
        // Nameplate capacity is reduced by supply constraints (fuel shortage,
        // reservoir depletion), never destroyed. Without a floor these effects
        // accumulate across a long game until the network can deliver nothing
        // and no player action can bring it back.
        s.baseCapacity = round(Math.max(BASE_CAPACITY_FLOOR, s.baseCapacity + delta), 2);
      } else if (e.field === 'upgradeBonus') {
        s.upgradeBonus = round(Math.max(0, s.upgradeBonus + delta), 2);
      } else {
        s[e.field] = round(clamp(s[e.field] + delta), 2);
      }
      return null;
    }
    case 'district': {
      const ids = resolveDistricts(e.scope, state, ctx);
      for (const id of ids) {
        const d = state.districts[id];
        if (!d) continue;
        d[e.field] = round(clamp(d[e.field] + e.delta * scale), 2);
      }
      return null;
    }
    case 'world': {
      const w = state.world;
      const delta = e.delta * scale;
      if (e.field === 'debt') {
        w.debt = round(Math.max(0, w.debt + delta), 2);
      } else if (e.field === 'treasury' || e.field === 'emergencyReserve') {
        w[e.field] = round(w[e.field] + delta, 2);
      } else if (e.field === 'dailyRevenue' || e.field === 'dailyOperatingCost') {
        w[e.field] = round(Math.max(0, w[e.field] + delta), 2);
      } else if (e.field === 'interestRate') {
        w.interestRate = round(clamp(w.interestRate + delta, 0.5, 18), 3);
      } else {
        w[e.field] = round(clamp(w[e.field] + delta), 2);
      }
      return null;
    }
    case 'law': {
      const law = state.law;
      const delta = e.delta * scale;
      if (e.field === 'detentionCapacity') {
        law.detentionCapacity = round(Math.max(0, law.detentionCapacity + delta), 2);
      } else {
        law[e.field] = round(clamp(law[e.field] + delta), 2);
      }
      return null;
    }
    case 'money': {
      const amount = e.amount * scale;
      if (e.source === 'reserve') {
        state.world.emergencyReserve = round(state.world.emergencyReserve + amount, 2);
      } else {
        state.world.treasury = round(state.world.treasury + amount, 2);
      }
      return null;
    }
    case 'building': {
      const id = ctx.incident?.target.buildingId ?? ctx.buildingId;
      if (!id) return null;
      const b = state.buildings[id];
      if (!b) return null;
      b[e.field] = round(clamp(b[e.field] + e.delta * scale), 2);
      return null;
    }
    case 'buildingVisual': {
      const id = ctx.incident?.target.buildingId ?? ctx.buildingId;
      if (!id) return null;
      const b = state.buildings[id];
      if (!b) return null;
      b.visual = e.visual;
      state.flags[`visual:${id}:${e.visual}`] = state.tick + e.minutes;
      return null;
    }
    case 'riskMod': {
      // Multiplicative modifiers stack; each carries its own expiry and source.
      state.riskMods.push({
        id: mintId(state, 'rm'),
        templateId: e.templateId,
        category: e.category,
        mul: e.mul,
        expiresTick: state.tick + e.minutes,
        source: ctx.source,
      });
      return null;
    }
    case 'vulnerability': {
      const ids = resolveDistricts(e.scope, state, ctx);
      for (const id of ids) {
        state.vulnerabilityMods.push({
          id: mintId(state, 'vm'),
          districtId: id,
          key: e.key,
          mul: e.mul,
          expiresTick: state.tick + e.minutes,
        });
        const d = state.districts[id];
        if (d) d.vulnerabilities[e.key] = round((d.vulnerabilities[e.key] ?? 1) * e.mul, 3);
      }
      return null;
    }
    case 'flag': {
      state.flags[e.id] = state.tick + e.minutes;
      return null;
    }
    case 'investigate': {
      // Detective capacity sets the pace; independence slows it but adds weight.
      const inv: Investigation = {
        id: mintId(state, 'inv'),
        kind: e.kind,
        label: e.label,
        incidentId: ctx.incident?.id,
        districtId: ctx.incident?.target.districtId ?? ctx.districtId,
        progress: 0,
        rate: round(1.6 + state.law.detectiveCapacity / 60, 3),
        independent: e.independent,
        startedTick: state.tick,
      };
      state.law.investigations.push(inv);
      return `${e.label} opened.`;
    }
    case 'emergencyPower': {
      const districtId =
        e.scope === 'citywide'
          ? 'citywide'
          : (ctx.incident?.target.districtId ?? ctx.districtId ?? 'civic_centre');
      // Re-declaring an active power extends it rather than stacking the cost.
      const existing = state.law.emergencyPowers.find(
        (p) => p.id === e.id && p.districtId === districtId,
      );
      if (existing) {
        existing.expiresTick = Math.max(existing.expiresTick, state.tick + e.minutes);
        return `${e.label} extended.`;
      }
      state.law.emergencyPowers.push({
        id: e.id,
        label: e.label,
        districtId,
        startedTick: state.tick,
        expiresTick: state.tick + e.minutes,
        libertyCostPerDay: e.libertyCostPerDay,
      });
      state.stats.emergencyPowersUsed += 1;
      return `${e.label} in force. Civil liberties will be billed daily until it expires.`;
    }
    case 'containment': {
      if (ctx.incident) {
        ctx.incident.containment = round(clamp(ctx.incident.containment + e.amount, 0, 1), 3);
      }
      return null;
    }
    case 'severity': {
      // Handled by the incident lifecycle; recorded here for completeness.
      if (ctx.incident && e.delta < 0) ctx.incident.containment = 1;
      return null;
    }
    case 'crowd': {
      const crowd = ctx.incident?.crowd;
      if (!crowd) return null;
      if (e.field === 'size') crowd.size = Math.max(0, Math.round(crowd.size + e.delta));
      else crowd.escalationPressure = round(clamp(crowd.escalationPressure + e.delta, 0, 1), 3);
      return null;
    }
    case 'crowdPosture': {
      const crowd = ctx.incident?.crowd;
      if (crowd) crowd.policePosture = e.posture;
      return null;
    }
    case 'negotiated': {
      const crowd = ctx.incident?.crowd;
      if (crowd) {
        crowd.negotiated = true;
        crowd.mood = 'peaceful';
        if (crowd.policePosture === 'forceful' || crowd.policePosture === 'contained') {
          crowd.policePosture = 'liaison';
        }
      }
      return null;
    }
    case 'resolve':
      // Resolution probability is evaluated by the action resolver.
      return null;
    case 'dispatch':
      // Dispatch requests are queued by the action resolver, which owns routing.
      return null;
    default:
      return null;
  }
}

/** Drop expired risk modifiers and restore vulnerabilities they altered. */
export function expireModifiers(state: SimState): void {
  if (state.riskMods.length > 0) {
    state.riskMods = state.riskMods.filter((m) => m.expiresTick > state.tick);
  }
  if (state.vulnerabilityMods.length > 0) {
    const stillActive = [];
    for (const m of state.vulnerabilityMods) {
      if (m.expiresTick > state.tick) {
        stillActive.push(m);
      } else {
        const d = state.districts[m.districtId];
        if (d && m.mul !== 0) {
          d.vulnerabilities[m.key] = round((d.vulnerabilities[m.key] ?? 1) / m.mul, 3);
        }
      }
    }
    state.vulnerabilityMods = stillActive;
  }
  for (const [key, expiry] of Object.entries(state.flags)) {
    if (expiry <= state.tick && !key.startsWith('__')) delete state.flags[key];
  }
}

export function hasFlag(state: SimState, id: string): boolean {
  const expiry = state.flags[id];
  return expiry !== undefined && expiry > state.tick;
}

/** Total multiplier applied to a template from all active risk modifiers. */
export function riskModifierFor(
  state: SimState,
  templateId: string,
  category: string,
): { mul: number; sources: { source: string; mul: number }[] } {
  let mul = 1;
  const sources: { source: string; mul: number }[] = [];
  for (const m of state.riskMods) {
    if (m.templateId && m.templateId !== templateId) continue;
    if (m.category && m.category !== category) continue;
    if (!m.templateId && !m.category) continue;
    mul *= m.mul;
    sources.push({ source: m.source, mul: m.mul });
  }
  return { mul, sources };
}
