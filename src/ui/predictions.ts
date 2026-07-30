/**
 * Predicted trade-offs.
 *
 * The visual spec requires every response option to communicate its trade-offs
 * without exposing the hidden rolls. These rows are derived from the action's
 * declared cost, speed and effects — never from the resolution probability — so
 * the player sees direction and magnitude, not the dice.
 */
import type { CompiledAction } from '@/data/loaders';
import type { Effect } from '@/simulation/types';

export type Tone = 'good' | 'bad' | 'mixed' | 'neutral';

export interface PredictionRow {
  label: string;
  value: string;
  tone: Tone;
}

export interface Prediction {
  rows: PredictionRow[];
  notes: string[];
}

function costBand(cost: number): { value: string; tone: Tone } {
  if (cost === 0) return { value: 'None', tone: 'good' };
  if (cost <= 40) return { value: 'Low', tone: 'good' };
  if (cost <= 90) return { value: 'Moderate', tone: 'neutral' };
  if (cost <= 160) return { value: 'High', tone: 'bad' };
  return { value: 'Very high', tone: 'bad' };
}

function speedBand(minutes: number): { value: string; tone: Tone } {
  if (minutes === 0) return { value: 'Immediate', tone: 'good' };
  if (minutes <= 60) return { value: 'Within the hour', tone: 'good' };
  if (minutes <= 360) return { value: 'Hours', tone: 'neutral' };
  if (minutes <= 1440) return { value: 'About a day', tone: 'neutral' };
  if (minutes <= 4320) return { value: 'Several days', tone: 'bad' };
  return { value: 'Over a week', tone: 'bad' };
}

/** Sum the net delta a set of effects applies to one world field. */
function worldDelta(effects: readonly Effect[], field: string): number {
  let total = 0;
  for (const e of effects) {
    if (e.t === 'world' && e.field === field) total += e.delta;
  }
  return total;
}

function lawDelta(effects: readonly Effect[], field: string): number {
  let total = 0;
  for (const e of effects) {
    if (e.t === 'law' && e.field === field) total += e.delta;
  }
  return total;
}

function districtDelta(effects: readonly Effect[], field: string): number {
  let total = 0;
  for (const e of effects) {
    if (e.t === 'district' && e.field === field) total += e.delta;
  }
  return total;
}

/** Direction words, scaled by magnitude. Deliberately vague about exact numbers. */
function direction(
  delta: number,
  goodWhenPositive: boolean,
  thresholds: [number, number] = [3, 8],
): { value: string; tone: Tone } | null {
  if (Math.abs(delta) < 0.5) return null;
  const magnitude =
    Math.abs(delta) >= thresholds[1] ? 'Significant' : Math.abs(delta) >= thresholds[0] ? 'Likely' : 'Slight';
  const rising = delta > 0;
  const good = rising === goodWhenPositive;
  return {
    value: `${magnitude} ${rising ? 'increase' : 'decrease'}`,
    tone: good ? 'good' : 'bad',
  };
}

/** Does this action raise or lower the probability of future incidents? */
function futureRisk(effects: readonly Effect[]): { value: string; tone: Tone } | null {
  let raising = 0;
  let lowering = 0;
  for (const e of effects) {
    if (e.t !== 'riskMod') continue;
    if (e.mul > 1.02) raising += 1;
    else if (e.mul < 0.98) lowering += 1;
  }
  if (raising === 0 && lowering === 0) return null;
  if (raising > 0 && lowering > 0) return { value: 'Shifts elsewhere', tone: 'mixed' };
  if (lowering > 0) return { value: `Reduced (${lowering})`, tone: 'good' };
  return { value: `Raised (${raising})`, tone: 'bad' };
}

/** Does it improve the reliability of a system? */
function reliability(effects: readonly Effect[], durable: boolean): { value: string; tone: Tone } | null {
  let condition = 0;
  let disruption = 0;
  let capacity = 0;
  let redundancy = 0;
  for (const e of effects) {
    if (e.t !== 'system') continue;
    if (e.field === 'condition') condition += e.delta;
    if (e.field === 'disruption') disruption += e.delta;
    if (e.field === 'baseCapacity' || e.field === 'upgradeBonus') capacity += e.delta;
    if (e.field === 'redundancy') redundancy += e.delta;
  }
  const improves = condition > 0 || disruption < 0 || capacity > 0 || redundancy > 0;
  const worsens = condition < 0 || capacity < 0;
  if (!improves && !worsens) return null;
  if (improves && worsens) return { value: 'Mixed', tone: 'mixed' };
  if (worsens) return { value: 'Reduced', tone: 'bad' };
  if (redundancy > 0 || capacity > 0 || durable) {
    return { value: 'Lasting improvement', tone: 'good' };
  }
  return { value: 'Temporary improvement', tone: 'good' };
}

export function predictAction(action: CompiledAction): Prediction {
  const c = action.content;
  const effects = c.effects;
  const rows: PredictionRow[] = [];

  const cost = costBand(action.cost);
  rows.push({ label: 'Cost', value: cost.value, tone: cost.tone });

  const speed = speedBand(action.delayMinutes);
  rows.push({ label: 'Speed', value: speed.value, tone: speed.tone });

  if (action.staffUse > 0) {
    rows.push({
      label: 'Crews',
      value: action.staffUse === 1 ? '1 crew' : `${action.staffUse} crews`,
      tone: action.staffUse >= 3 ? 'bad' : 'neutral',
    });
  }

  const durable = action.class === 'infrastructure' || !!c.policy;

  const rel = reliability(effects, durable);
  if (rel) rows.push({ label: 'Reliability', value: rel.value, tone: rel.tone });

  const trust = direction(worldDelta(effects, 'publicTrust') + action.trustImpact, true);
  if (trust) rows.push({ label: 'Trust', value: trust.value, tone: trust.tone });

  const liberties = direction(
    worldDelta(effects, 'civilLiberties') + action.civilLibertyImpact,
    true,
    [3, 7],
  );
  if (liberties) {
    rows.push({
      label: 'Civil liberties',
      // Liberty losses are called out as a risk, matching the spec's example.
      value: liberties.tone === 'bad' ? `${liberties.value.split(' ')[0]} risk` : liberties.value,
      tone: liberties.tone,
    });
  }

  const integrity = direction(
    worldDelta(effects, 'institutionalIntegrity') + action.integrityImpact,
    true,
  );
  if (integrity) rows.push({ label: 'Integrity', value: integrity.value, tone: integrity.tone });

  const morale = direction(worldDelta(effects, 'civilServiceMorale'), true, [4, 9]);
  if (morale) rows.push({ label: 'Staff morale', value: morale.value, tone: morale.tone });

  const commerce = direction(districtDelta(effects, 'commercialActivity'), true, [6, 15]);
  if (commerce) rows.push({ label: 'Local trade', value: commerce.value, tone: commerce.tone });

  const misconduct = direction(lawDelta(effects, 'misconductRisk'), false, [5, 11]);
  if (misconduct) rows.push({ label: 'Misconduct risk', value: misconduct.value, tone: misconduct.tone });

  const organised = direction(lawDelta(effects, 'organisedCrimeInfluence'), false, [5, 10]);
  if (organised) rows.push({ label: 'Organised crime', value: organised.value, tone: organised.tone });

  const risk = futureRisk(effects);
  if (risk) rows.push({ label: 'Future risk', value: risk.value, tone: risk.tone });

  if (c.policy) {
    rows.push({
      label: 'Ongoing cost',
      value: `${c.policy.dailyCost} MC/day`,
      tone: c.policy.dailyCost > 5 ? 'bad' : 'neutral',
    });
  }

  const emergencyPower = effects.find((e) => e.t === 'emergencyPower');
  if (emergencyPower && emergencyPower.t === 'emergencyPower') {
    const days = emergencyPower.minutes / 1440;
    rows.push({
      label: 'Expires in',
      value: days >= 1 ? `${days.toFixed(days < 2 ? 1 : 0)} days` : `${Math.round(emergencyPower.minutes / 60)}h`,
      tone: 'neutral',
    });
  }

  const notes = [...(c.notes ?? [])];
  // The uncertainty of the outcome is stated, never the number behind it.
  if (c.resolveChance !== undefined && c.resolveChance < 0.5) {
    notes.push('May not resolve the incident on its own.');
  }

  return { rows, notes };
}

/** Short label for an action class, used on the chip. */
export const ACTION_CLASS_LABEL: Record<string, string> = {
  immediate: 'Immediate',
  administrative: 'Admin',
  policy: 'Policy',
  infrastructure: 'Infrastructure',
  emergency: 'Emergency',
};

export const PHILOSOPHY_LABEL: Record<string, string> = {
  containment: 'Containment',
  administrative: 'Administrative',
  negotiated: 'Negotiated',
  investigation: 'Investigation',
  structural: 'Structural',
  reallocation: 'Reallocation',
  emergency_powers: 'Emergency powers',
};
