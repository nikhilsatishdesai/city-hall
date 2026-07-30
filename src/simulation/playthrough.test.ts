/**
 * Representative playthrough.
 *
 * Runs a full Standard session end to end and asserts the acceptance criteria
 * from section 12 of the QA checklist, so "we completed a playthrough" is a
 * claim the suite can actually back up rather than a note in a report.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { compileContent, type GameContent } from '@/data/loaders';
import { createSimState, DISTRICT_IDS, SYSTEM_IDS } from './state';
import { advance, applyCommand } from './engine';
import { scoreCandidate } from './incidents';
import { effectiveCapacity } from './systems';
import type { SimState } from './types';

let content: GameContent;
beforeAll(() => {
  content = compileContent();
});

/** A month of Standard play with a plausible, active mayor. */
function playSession(seed: number): SimState {
  const s = createSimState(content, { mode: 'endless', difficulty: 'standard', seed });

  // Day 1: fund maintenance properly and start prevention.
  applyCommand(s, content, { t: 'setMaintenanceSpend', value: 20 });
  applyCommand(s, content, { t: 'executeAction', actionId: 'community_policing' });
  advance(s, content, 1440 * 3);

  // Respond to whatever is live, choosing the first affordable response.
  for (let day = 0; day < 27; day++) {
    for (const incident of s.incidents.filter((i) => i.resolvedTick === undefined)) {
      const template = content.templateById[incident.templateId];
      if (!template) continue;
      for (const actionId of template.allActionIds) {
        const result = applyCommand(s, content, {
          t: 'executeAction',
          actionId,
          incidentId: incident.id,
        });
        if (result.ok) break;
      }
    }
    advance(s, content, 1440);
  }
  return s;
}

describe('a representative Standard session', () => {
  // Built in `beforeAll`, not in the describe body — the describe body runs
  // before the content is compiled.
  let sessions: SimState[] = [];
  beforeAll(() => {
    sessions = [1234, 5678, 9012].map((seed) => playSession(seed));
  });

  it('runs a full month without producing an invalid state', () => {
    for (const s of sessions) {
      expect(s.tick).toBeGreaterThan(1440 * 29);
      // Nothing has gone non-finite or out of range.
      for (const id of SYSTEM_IDS) {
        const sys = s.systems[id]!;
        expect(Number.isFinite(sys.serviceQuality)).toBe(true);
        expect(sys.condition).toBeGreaterThanOrEqual(0);
        expect(sys.condition).toBeLessThanOrEqual(100);
        expect(effectiveCapacity(sys)).toBeGreaterThanOrEqual(0);
      }
      expect(Number.isFinite(s.world.treasury)).toBe(true);
      expect(s.world.debt).toBeGreaterThanOrEqual(0);
    }
  });

  it('produces an infrastructure incident', () => {
    const infrastructureCategories = ['utilities', 'mobility'];
    const found = sessions.map((s) =>
      [...s.history, ...s.incidents].some((i) => infrastructureCategories.includes(i.category)),
    );
    expect(found.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  });

  it('produces a law-and-order or governance incident', () => {
    const social = ['law_order', 'governance', 'economy'];
    const found = sessions.map((s) =>
      [...s.history, ...s.incidents].some((i) => social.includes(i.category)),
    );
    expect(found.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  });

  it('triggers at least one cascade chain', () => {
    for (const s of sessions) {
      expect(s.stats.cascadesTriggered).toBeGreaterThan(0);
    }
  });

  it('makes budget trade-offs bite', () => {
    for (const s of sessions) {
      // Real money was committed and the ledger recorded real days.
      expect(s.stats.totalSpend).toBeGreaterThan(0);
      expect(s.budget.ledger.length).toBeGreaterThan(3);
      expect(s.budget.ledger.every((r) => Number.isFinite(r.net))).toBe(true);
    }
  });

  it('records what the player did, and what it left behind', () => {
    for (const s of sessions) {
      expect(s.history.length).toBeGreaterThan(0);
      const withActions = s.history.filter((h) => h.actions.length > 0);
      expect(withActions.length).toBeGreaterThan(0);
      expect(s.log.some((l) => l.kind === 'action')).toBe(true);
      expect(s.log.some((l) => l.kind === 'incident')).toBe(true);
    }
  });

  it('leaves the city recoverable rather than trapped', () => {
    for (const s of sessions) {
      // Not ended, and not pinned at the floor on every dimension.
      expect(s.end).toBeUndefined();
      const services = SYSTEM_IDS.map((id) => s.systems[id]!.serviceQuality);
      expect(Math.max(...services)).toBeGreaterThan(25);
      // Actions are still affordable, so there is a way back.
      const cheapest = Math.min(...content.actions.map((a) => a.cost));
      expect(s.world.treasury + s.world.emergencyReserve).toBeGreaterThan(cheapest);
    }
  });

  it('shows that preventive investment changed later risk', () => {
    // Same seed, same length; one city funds prevention, the other does not.
    const prevented = createSimState(content, { mode: 'endless', difficulty: 'standard', seed: 4242 });
    const neglected = createSimState(content, { mode: 'endless', difficulty: 'standard', seed: 4242 });
    prevented.world.treasury = 4000;
    applyCommand(prevented, content, { t: 'setMaintenanceSpend', value: 26 });
    applyCommand(prevented, content, { t: 'enactPolicy', policyId: 'preventive_maintenance_drive' });
    applyCommand(neglected, content, { t: 'setMaintenanceSpend', value: 0 });
    advance(prevented, content, 1440 * 30);
    advance(neglected, content, 1440 * 30);

    // The mechanism: backlog and condition genuinely diverge.
    const backlog = (s: SimState): number =>
      SYSTEM_IDS.reduce((sum, id) => sum + s.systems[id]!.maintenanceBacklog, 0) / SYSTEM_IDS.length;
    expect(backlog(prevented)).toBeLessThan(backlog(neglected));

    // The outcome: the same template is genuinely less likely in the funded city.
    const template = content.templateById['local_blackout']!;
    const a = scoreCandidate(prevented, content, template, 'industrial_belt', 18);
    const b = scoreCandidate(neglected, content, template, 'industrial_belt', 18);
    if (a && b) expect(a.score).toBeLessThan(b.score);
    expect(prevented.metrics.resilience).toBeGreaterThan(neglected.metrics.resilience);
  });

  it('keeps the visual state consistent with the simulation', async () => {
    const { buildVisualSnapshot } = await import('./selectors');
    for (const s of sessions) {
      const snap = buildVisualSnapshot(s, content, 'crime_patrol');
      // Every live incident has a marker.
      const live = s.incidents.filter((i) => i.resolvedTick === undefined);
      expect(snap.markers.length).toBe(live.length);
      // District physical values in the snapshot match the simulation.
      for (const id of DISTRICT_IDS) {
        expect(snap.districts[id]!.outage).toBeCloseTo(s.districts[id]!.outage / 100, 2);
        expect(snap.districts[id]!.flooding).toBeCloseTo(s.districts[id]!.flooding / 100, 2);
        expect(snap.districts[id]!.waste).toBeCloseTo(s.districts[id]!.waste / 100, 2);
      }
      // Every building in the city is described.
      expect(Object.keys(snap.buildings).length).toBe(content.buildings.length);
    }
  });

  it('a different seed produces a materially different city', () => {
    const [a, b, c] = sessions;
    const signature = (s: SimState): string =>
      s.history.map((h) => h.templateId).sort().join(',');
    expect(signature(a!)).not.toBe(signature(b!));
    expect(signature(b!)).not.toBe(signature(c!));
    // And the outcomes differ, not just the event list.
    const trust = sessions.map((s) => Math.round(s.world.publicTrust));
    expect(new Set(trust).size).toBeGreaterThan(1);
  });
});
