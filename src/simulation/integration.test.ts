/**
 * Integration tests.
 *
 * These cover the cross-system behaviours the design documents call out
 * explicitly: cascades, response trade-offs, and the law-and-order branches.
 * They run the real engine with no UI involved.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { compileContent, type GameContent } from '@/data/loaders';
import { createSimState, DISTRICT_IDS } from './state';
import { advance, applyCommand } from './engine';
import {
  buildCandidates,
  materialise,
  resolveIncident,
  scoreCandidate,
  severityIndex,
  sortIncidents,
  updateIncidents,
} from './incidents';
import { actionAvailability, offeredActions } from './actions';
import {
  effectiveCapacity,
  propagateDependencies,
  totalDisruption,
  updateServiceQuality,
} from './systems';
import { crimeBreakdown } from './law-order';
import { responseTime, route, closeEdge } from './dispatch';
import { trustBreakdown } from './economy';
import type { Incident, SimState } from './types';

let content: GameContent;
beforeAll(() => {
  content = compileContent();
});

function fresh(overrides: Partial<Parameters<typeof createSimState>[1]> = {}): SimState {
  return createSimState(content, {
    mode: 'endless',
    difficulty: 'standard',
    seed: 742019,
    ...overrides,
  });
}

/** Force a specific incident into existence for a branch test. */
function spawn(
  state: SimState,
  templateId: string,
  districtId: (typeof DISTRICT_IDS)[number] = 'civic_centre',
  severity?: Incident['severity'],
): Incident {
  const template = content.templateById[templateId];
  if (!template) throw new Error(`unknown template ${templateId}`);
  const kind = template.content.targetKind;
  let target: Incident['target'];
  if (kind === 'building') {
    const types = template.content.targetBuildingTypes;
    const building =
      content.buildings.find((b) => b.district === districtId && (!types || types.includes(b.type))) ??
      content.buildings.find((b) => !types || types.includes(b.type))!;
    target = { kind: 'building', districtId: building.district, buildingId: building.id, label: building.name };
  } else if (kind === 'road') {
    target = { kind: 'road', districtId, roadEdgeId: 'e_h_2_2', label: 'test route' };
  } else if (kind === 'network') {
    target = { kind: 'network', districtId, label: 'network' };
  } else {
    target = { kind: 'district', districtId, label: districtId };
  }
  return materialise(state, content, template, target, 1, severity);
}

/* ------------------------------------------------------------------ *
 * Cascades
 * ------------------------------------------------------------------ */

describe('blackout cascade', () => {
  it('raises the eligibility weight of signal failure and pump failure', () => {
    const s = fresh();
    const before = {
      signal: scoreCandidate(s, content, content.templateById['signal_failure']!, 'civic_centre', 12),
      pump: scoreCandidate(s, content, content.templateById['pump_failure']!, 'riverside', 12),
    };
    spawn(s, 'local_blackout', 'civic_centre', 'active');
    const after = {
      signal: scoreCandidate(s, content, content.templateById['signal_failure']!, 'civic_centre', 12),
      pump: scoreCandidate(s, content, content.templateById['pump_failure']!, 'riverside', 12),
    };
    expect(after.signal!.score).toBeGreaterThan(before.signal!.score);
    expect(after.pump!.score).toBeGreaterThan(before.pump!.score);
    // The cascade is a weight change, not an automatic spawn.
    expect(s.incidents.filter((i) => i.resolvedTick === undefined)).toHaveLength(1);
  });

  it('names the cascade as the source so the player can see why', () => {
    const s = fresh();
    spawn(s, 'local_blackout', 'civic_centre', 'active');
    const candidate = scoreCandidate(
      s,
      content,
      content.templateById['signal_failure']!,
      'civic_centre',
      12,
    );
    expect(candidate!.factors.some((f) => f.label.includes('cascade'))).toBe(true);
  });

  it('propagates a failing grid into water and mobility disruption', () => {
    const s = fresh();
    s.systems.electricity.condition = 6;
    s.systems.electricity.staffing = 10;
    s.systems.electricity.disruption = 0.9;
    const waterBefore = effectiveCapacity(s.systems.water);
    for (let i = 0; i < 40; i++) {
      updateServiceQuality(s);
      propagateDependencies(s, content);
    }
    // Cascade pressure is tracked separately from the incident's own disruption.
    expect(s.systems.water.dependencyDisruption).toBeGreaterThan(0.05);
    expect(s.systems.mobility.dependencyDisruption).toBeGreaterThan(0.05);
    expect(totalDisruption(s.systems.water)).toBeGreaterThan(0.05);
    // Effective capacity must actually fall, not just a flag change.
    expect(effectiveCapacity(s.systems.water)).toBeLessThan(waterBefore * 0.95);
  });

  it('does not let cascade pressure inflate beyond the shortfall causing it', () => {
    // Steady state must equal the penalty, not a multiple of it, or a mild
    // upstream dip becomes permanent downstream capacity loss.
    const s = fresh();
    s.systems.electricity.serviceQuality = 35;
    for (let i = 0; i < 400; i++) propagateDependencies(s, content);
    expect(s.systems.water.dependencyDisruption).toBeLessThan(0.35);
    expect(s.systems.water.dependencyDisruption).toBeGreaterThan(0.1);
  });

  it('lets redundancy absorb part of a cascade', () => {
    const weak = fresh();
    const strong = fresh();
    strong.systems.water.redundancy = 0.8;
    for (const s of [weak, strong]) {
      s.systems.electricity.condition = 6;
      s.systems.electricity.disruption = 0.9;
      for (let i = 0; i < 40; i++) {
        updateServiceQuality(s);
        propagateDependencies(s, content);
      }
    }
    expect(strong.systems.water.dependencyDisruption).toBeLessThan(
      weak.systems.water.dependencyDisruption,
    );
  });
});

describe('traffic delaying emergency response', () => {
  it('increases ambulance response time as congestion rises', () => {
    const s = fresh();
    const clear = responseTime(s, 'ambulance', 'n1_1');
    for (const id of DISTRICT_IDS) s.districts[id]!.congestion = 95;
    const jammed = responseTime(s, 'ambulance', 'n1_1');
    expect(jammed).toBeGreaterThan(clear * 1.15);
  });

  it('reroutes around a closed edge', () => {
    const s = fresh();
    const direct = route(s, 'n0_0', 'n1_0');
    expect(direct.edges).toEqual(['e_h_0_0']);
    closeEdge(s, 'e_h_0_0', 600);
    const diverted = route(s, 'n0_0', 'n1_0');
    expect(diverted.edges).not.toContain('e_h_0_0');
    expect(diverted.minutes).toBeGreaterThan(direct.minutes);
    expect(diverted.blocked).toBe(false);
  });

  it('still delivers responders when every route is closed, but very late', () => {
    const s = fresh();
    // Isolate the corner node completely.
    closeEdge(s, 'e_h_0_0', 600);
    closeEdge(s, 'e_v_0_0', 600);
    const r = route(s, 'n1_1', 'n0_0');
    expect(r.blocked).toBe(true);
    expect(r.minutes).toBeGreaterThan(0);
  });

  it('makes hospital pressure rise when ambulances are gridlocked', () => {
    // Measured against a control, because pressure also relaxes toward its own
    // target over the same window.
    const gridlocked = fresh();
    const control = fresh();
    for (const s of [gridlocked, control]) {
      for (const id of DISTRICT_IDS) s.districts[id]!.congestion = 90;
    }
    spawn(gridlocked, 'ambulance_gridlock', 'civic_centre', 'critical');
    advance(gridlocked, content, 600);
    advance(control, content, 600);
    expect(gridlocked.districts.civic_centre!.hospitalPressure).toBeGreaterThan(
      control.districts.civic_centre!.hospitalPressure,
    );
  });
});

describe('low water pressure and fire suppression', () => {
  it('reduces fire-response service quality when water fails', () => {
    const s = fresh();
    const before = s.districts.old_town!.service.fire_disaster;
    s.systems.water.condition = 8;
    s.systems.water.disruption = 0.85;
    s.districts.old_town!.leak = 90;
    advance(s, content, 400);
    expect(s.districts.old_town!.service.fire_disaster).toBeLessThan(before);
  });

  it('lowers the chance a fire response succeeds', () => {
    // Same seed, same action; only water pressure differs.
    const attempt = (waterOk: boolean): number => {
      let resolved = 0;
      for (let seed = 0; seed < 40; seed++) {
        const s = fresh({ seed: 1000 + seed });
        if (!waterOk) {
          s.systems.water.condition = 5;
          s.systems.water.disruption = 0.9;
          for (const id of DISTRICT_IDS) s.districts[id]!.service.water = 5;
        } else {
          for (const id of DISTRICT_IDS) s.districts[id]!.service.water = 95;
        }
        const inc = spawn(s, 'residential_fire', 'old_town', 'active');
        // Let the engines arrive so the arrival gate is not what is being measured.
        advance(s, content, 30);
        applyCommand(s, content, {
          t: 'executeAction',
          actionId: 'dispatch_fire_units',
          incidentId: inc.id,
        });
        if (inc.resolvedTick !== undefined) resolved += 1;
      }
      return resolved;
    };
    expect(attempt(false)).toBeLessThan(attempt(true));
  });
});

/* ------------------------------------------------------------------ *
 * Protest and public order
 * ------------------------------------------------------------------ */

describe('peaceful protest', () => {
  it('stays peaceful under good conditions', () => {
    const s = fresh();
    // A well-run, trusted, well-trained city.
    s.world.publicTrust = 88;
    s.world.communicationCredibility = 90;
    s.world.civilLiberties = 92;
    s.law.training = 92;
    s.law.communityRelations = 90;
    s.law.misconductRisk = 4;
    s.law.publicOrderPressure = 4;
    for (const id of DISTRICT_IDS) {
      s.districts[id]!.grievance = 12;
      s.districts[id]!.disorder = 0;
    }
    const inc = spawn(s, 'peaceful_protest', 'civic_centre', 'active');
    advance(s, content, 1440);
    expect(inc.crowd!.mood).toBe('peaceful');
    expect(inc.severity).not.toBe('critical');
    expect(inc.severity).not.toBe('citywide');
  });

  it('is never capable of escalating past Active on its own', () => {
    const s = fresh();
    // Deliberately terrible conditions.
    s.world.publicTrust = 5;
    s.world.communicationCredibility = 5;
    s.law.misconductRisk = 95;
    s.law.training = 5;
    for (const id of DISTRICT_IDS) s.districts[id]!.grievance = 98;
    const inc = spawn(s, 'peaceful_protest', 'civic_centre', 'active');
    advance(s, content, 4320);
    // The template caps at Active. Disorder is a separate incident, not this one.
    expect(severityIndex(inc.severity)).toBeLessThanOrEqual(severityIndex('active'));
  });

  it('is never tagged or categorised as crime', () => {
    const protest = content.templateById['peaceful_protest']!;
    expect(protest.content.tags).toContain('peaceful');
    expect(protest.content.tags).not.toContain('crime');
    expect(protest.content.tags).not.toContain('disorder');
    // Nor does it add to district crime pressure on spawn.
    const s = fresh();
    const before = s.districts.civic_centre!.crimePressure;
    spawn(s, 'peaceful_protest', 'civic_centre', 'active');
    expect(s.districts.civic_centre!.crimePressure).toBe(before);
  });

  it('always offers a negotiated route', () => {
    const s = fresh();
    const inc = spawn(s, 'peaceful_protest', 'civic_centre', 'active');
    const offered = offeredActions(s, content, inc);
    const negotiate = offered.find((o) => o.action.id === 'negotiate_protest');
    expect(negotiate).toBeDefined();
    expect(negotiate!.availability.available).toBe(true);
  });

  it('de-escalates when negotiated', () => {
    const s = fresh();
    for (const id of DISTRICT_IDS) s.districts[id]!.grievance = 70;
    const inc = spawn(s, 'peaceful_protest', 'civic_centre', 'active');
    const before = inc.crowd!.escalationPressure;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'negotiate_protest',
      incidentId: inc.id,
    });
    // Meeting organisers takes half an hour, not zero.
    advance(s, content, content.actionById['negotiate_protest']!.delayMinutes + 5);
    expect(inc.crowd!.negotiated).toBe(true);
    expect(inc.crowd!.escalationPressure).toBeLessThan(before);
    expect(s.districts.civic_centre!.grievance).toBeLessThan(70);
  });

  it('is negotiable quickly enough to matter', () => {
    // The speed axis has to be real: talking is fast, building is slow.
    expect(content.actionById['negotiate_protest']!.delayMinutes).toBeLessThanOrEqual(60);
    expect(content.actionById['upgrade_substation']!.delayMinutes).toBeGreaterThanOrEqual(1440);
  });

  it('raises escalation pressure when policed forcefully', () => {
    const s = fresh();
    for (const id of DISTRICT_IDS) s.districts[id]!.grievance = 55;
    const inc = spawn(s, 'peaceful_protest', 'civic_centre', 'active');
    const before = inc.crowd!.escalationPressure;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'deploy_crowd_control',
      incidentId: inc.id,
    });
    expect(inc.crowd!.policePosture).toBe('forceful');
    expect(inc.crowd!.escalationPressure).toBeGreaterThan(before);
  });

  it('keeps disorder as a separate condition from assembly', () => {
    const s = fresh();
    const protest = spawn(s, 'peaceful_protest', 'university_heights', 'active');
    const disorderBefore = s.districts.university_heights!.disorder;
    advance(s, content, 300);
    // A peaceful assembly does not itself create disorder.
    expect(s.districts.university_heights!.disorder).toBeLessThanOrEqual(disorderBefore + 0.01);
    expect(protest.crowd!.mood).toBe('peaceful');
    // Public disorder is its own template with its own conditions.
    const disorder = content.templateById['public_disorder']!;
    expect(disorder.content.tags).toContain('disorder');
    expect(disorder.content.requires?.some((c) => c.t === 'district' && c.field === 'disorder')).toBe(
      true,
    );
  });
});

/* ------------------------------------------------------------------ *
 * Civil liberties and emergency powers
 * ------------------------------------------------------------------ */

describe('emergency powers and civil liberties', () => {
  it('charges civil liberties for an aggressive response', () => {
    const s = fresh();
    const before = s.world.civilLiberties;
    const inc = spawn(s, 'public_disorder', 'old_town', 'critical');
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'deploy_crowd_control',
      incidentId: inc.id,
    });
    expect(s.world.civilLiberties).toBeLessThan(before);
  });

  it('costs more liberty for a curfew than for a negotiated route', () => {
    const runWith = (actionId: string): number => {
      const s = fresh();
      const inc = spawn(s, 'public_disorder', 'old_town', 'critical');
      const before = s.world.civilLiberties;
      applyCommand(s, content, { t: 'executeAction', actionId, incidentId: inc.id });
      advance(s, content, 1440);
      return before - s.world.civilLiberties;
    };
    expect(runWith('temporary_curfew')).toBeGreaterThan(runWith('negotiate_protest'));
  });

  it('bills liberties for every day an emergency power stays in force', () => {
    const s = fresh();
    const inc = spawn(s, 'public_disorder', 'old_town', 'critical');
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'temporary_curfew',
      incidentId: inc.id,
    });
    const afterDeclaration = s.world.civilLiberties;
    expect(s.law.emergencyPowers).toHaveLength(1);
    advance(s, content, 1440);
    expect(s.world.civilLiberties).toBeLessThan(afterDeclaration);
  });

  it('expires emergency powers and lets liberties recover', () => {
    const s = fresh();
    const inc = spawn(s, 'public_disorder', 'old_town', 'critical');
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'temporary_curfew',
      incidentId: inc.id,
    });
    advance(s, content, 2160 + 60);
    expect(s.law.emergencyPowers).toHaveLength(0);
    const low = s.world.civilLiberties;
    advance(s, content, 1440 * 12);
    expect(s.world.civilLiberties).toBeGreaterThan(low);
    expect(s.log.some((l) => l.text.includes('expired'))).toBe(true);
  });

  it('requires council support for a curfew', () => {
    const s = fresh();
    s.world.councilSupport = 12;
    const inc = spawn(s, 'public_disorder', 'old_town', 'critical');
    const result = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'temporary_curfew',
      incidentId: inc.id,
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toContain('council');
  });

  it('raises misconduct-claim risk after forceful crowd control', () => {
    const s = fresh();
    const before = scoreCandidate(
      s,
      content,
      content.templateById['police_misconduct_claim']!,
      'civic_centre',
      12,
    );
    s.law.misconductRisk = 40;
    const inc = spawn(s, 'public_disorder', 'civic_centre', 'critical');
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'deploy_crowd_control',
      incidentId: inc.id,
    });
    const after = scoreCandidate(
      s,
      content,
      content.templateById['police_misconduct_claim']!,
      'civic_centre',
      12,
    );
    expect(after!.score).toBeGreaterThan(before?.score ?? 0);
  });
});

/* ------------------------------------------------------------------ *
 * Accountability
 * ------------------------------------------------------------------ */

describe('misconduct and corruption branches', () => {
  it('an independent probe raises integrity more than an internal one', () => {
    const independent = fresh();
    const internal = fresh();
    const iInc = spawn(independent, 'police_misconduct_claim', 'civic_centre', 'active');
    applyCommand(independent, content, {
      t: 'executeAction',
      actionId: 'independent_misconduct_probe',
      incidentId: iInc.id,
    });
    const nInc = spawn(internal, 'police_misconduct_claim', 'civic_centre', 'active');
    applyCommand(internal, content, {
      t: 'executeAction',
      actionId: 'suspend_accused_officers',
      incidentId: nInc.id,
    });
    advance(independent, content, 300);
    advance(internal, content, 300);
    expect(independent.world.institutionalIntegrity).toBeGreaterThan(
      internal.world.institutionalIntegrity,
    );
    expect(independent.law.investigations.length).toBe(1);
    expect(independent.law.investigations[0]!.independent).toBe(true);
  });

  it('runs an investigation to a real outcome', () => {
    const s = fresh();
    s.law.misconductRisk = 92;
    const inc = spawn(s, 'police_misconduct_claim', 'civic_centre', 'active');
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'independent_misconduct_probe',
      incidentId: inc.id,
    });
    advance(s, content, 4320);
    const finished = s.law.investigations.filter((i) => i.outcome);
    expect(
      finished.length > 0 || s.log.some((l) => l.kind === 'law' && /substantiated|no wrongdoing|inconclusively/.test(l.text)),
    ).toBe(true);
  });

  it('substantiates findings more often when the institution is genuinely compromised', () => {
    const count = (misconductRisk: number): number => {
      let substantiated = 0;
      for (let seed = 0; seed < 30; seed++) {
        const s = fresh({ seed: 3000 + seed });
        s.law.misconductRisk = misconductRisk;
        const inc = spawn(s, 'police_misconduct_claim', 'civic_centre', 'active');
        applyCommand(s, content, {
          t: 'executeAction',
          actionId: 'independent_misconduct_probe',
          incidentId: inc.id,
        });
        advance(s, content, 4320);
        if (s.law.misconductSubstantiated > 0) substantiated += 1;
      }
      return substantiated;
    };
    expect(count(90)).toBeGreaterThan(count(6));
  });

  it('emergency procurement raises the risk of a procurement scandal', () => {
    const s = fresh();
    const before = scoreCandidate(
      s,
      content,
      content.templateById['procurement_scandal']!,
      'civic_centre',
      12,
    );
    const inc = spawn(s, 'medicine_shortage', 'civic_centre', 'active');
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'emergency_procurement',
      incidentId: inc.id,
    });
    const after = scoreCandidate(
      s,
      content,
      content.templateById['procurement_scandal']!,
      'civic_centre',
      12,
    );
    expect(after!.score).toBeGreaterThan((before?.score ?? 0) * 1.5);
    expect(s.world.institutionalIntegrity).toBeLessThan(content.world.institutionalIntegrity);
  });

  it('procurement reform reduces future corruption risk for a long time', () => {
    const s = fresh();
    s.world.treasury = 900;
    const before = scoreCandidate(
      s,
      content,
      content.templateById['procurement_scandal']!,
      'civic_centre',
      12,
    );
    applyCommand(s, content, { t: 'executeAction', actionId: 'procurement_reform' });
    advance(s, content, 1500);
    const after = scoreCandidate(
      s,
      content,
      content.templateById['procurement_scandal']!,
      'civic_centre',
      12,
    );
    // Reform can push integrity above the template's eligibility threshold
    // entirely, which is a stronger outcome than a reduced weight.
    expect(after === null || after.score < before!.score).toBe(true);
    expect(s.policies['procurement_reform']).toBeDefined();
    expect(s.world.institutionalIntegrity).toBeGreaterThan(content.world.institutionalIntegrity);
  });

  it('offers accountability, transparency and structural routes on a corruption leak', () => {
    const s = fresh();
    s.world.corruptionExposure = 30;
    const inc = spawn(s, 'corruption_leak', 'civic_centre', 'active');
    const offered = offeredActions(s, content, inc);
    const philosophies = new Set(offered.map((o) => o.action.content.philosophy));
    expect(philosophies.has('investigation')).toBe(true);
    expect(philosophies.has('administrative')).toBe(true);
    expect(philosophies.has('structural')).toBe(true);
  });
});

/* ------------------------------------------------------------------ *
 * Prevention
 * ------------------------------------------------------------------ */

describe('preventive investment', () => {
  it('a substation upgrade lowers later blackout and overload risk', () => {
    const s = fresh();
    s.world.treasury = 1500;
    const before = {
      blackout: scoreCandidate(s, content, content.templateById['local_blackout']!, 'industrial_belt', 18)!,
      overload: scoreCandidate(s, content, content.templateById['transformer_overload']!, 'industrial_belt', 18),
    };
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'upgrade_substation',
      buildingId: 'main_substation',
      districtId: 'industrial_belt',
    });
    // It is an infrastructure action, so it needs time to complete.
    advance(s, content, content.actionById['upgrade_substation']!.delayMinutes + 60);
    const after = scoreCandidate(
      s,
      content,
      content.templateById['local_blackout']!,
      'industrial_belt',
      18,
    )!;
    expect(after.score).toBeLessThan(before.blackout.score);
    expect(s.systems.electricity.redundancy).toBeGreaterThan(0.12);
    expect(before.overload).toBeDefined();
  });

  it('fire safety inspections lower fire risk across the city', () => {
    const s = fresh();
    const before = scoreCandidate(s, content, content.templateById['residential_fire']!, 'old_town', 2)!;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'fire_safety_inspections',
      districtId: 'old_town',
    });
    advance(s, content, content.actionById['fire_safety_inspections']!.delayMinutes + 30);
    const after = scoreCandidate(s, content, content.templateById['residential_fire']!, 'old_town', 2)!;
    expect(after.score).toBeLessThan(before.score);
    expect(s.districts.old_town!.vulnerabilities['fire']).toBeLessThan(
      content.districtById.old_town!.vulnerabilities['fire']!,
    );
  });

  it('street lighting reduces burglary risk and district darkness', () => {
    const s = fresh();
    s.world.treasury = 900;
    for (const id of DISTRICT_IDS) {
      s.districts[id]!.darkness = 70;
      s.districts[id]!.crimePressure = 55;
    }
    const before = scoreCandidate(s, content, content.templateById['burglary_spike']!, 'old_town', 2)!;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'street_lighting_program',
      districtId: 'old_town',
    });
    advance(s, content, content.actionById['street_lighting_program']!.delayMinutes + 30);
    expect(s.districts.old_town!.darkness).toBeLessThan(70);
    const after = scoreCandidate(s, content, content.templateById['burglary_spike']!, 'old_town', 2);
    // Either the score dropped, or the template is no longer even eligible.
    expect(after === null || after.score < before.score).toBe(true);
  });

  it('maintenance spending measurably reduces total incidents over time', () => {
    const runWith = (spend: number): number => {
      let total = 0;
      for (const seed of [11, 22, 33, 44]) {
        const s = fresh({ seed });
        applyCommand(s, content, { t: 'setMaintenanceSpend', value: spend });
        advance(s, content, 1440 * 40);
        total += s.stats.incidentsDetected;
      }
      return total;
    };
    const neglected = runWith(0);
    const maintained = runWith(30);
    expect(maintained).toBeLessThan(neglected);
  });

  it('community policing raises suppression and lowers the crime target', () => {
    // Compared against a control that ran for the same duration, so ordinary
    // drift is not mistaken for the policy's effect.
    const withPolicy = fresh();
    const control = fresh();
    applyCommand(withPolicy, content, { t: 'executeAction', actionId: 'community_policing' });
    const settle = content.actionById['community_policing']!.delayMinutes + 10;
    advance(withPolicy, content, settle);
    advance(control, content, settle);
    const after = crimeBreakdown(withPolicy, 'old_town', content);
    const before = crimeBreakdown(control, 'old_town', content);
    expect(after.suppression).toBeGreaterThan(before.suppression);
    expect(after.target).toBeLessThan(before.target);
    expect(withPolicy.law.communityRelations).toBeGreaterThan(control.law.communityRelations);
  });

  it('community policing lowers crime pressure on average over many runs', () => {
    // Averaged across seeds, because a single run is dominated by which
    // incidents happened to spawn.
    const avg = (usePolicy: boolean): number => {
      let total = 0;
      const seeds = [101, 202, 303, 404, 505, 606];
      for (const seed of seeds) {
        const s = fresh({ seed });
        if (usePolicy) {
          applyCommand(s, content, { t: 'executeAction', actionId: 'community_policing' });
          applyCommand(s, content, { t: 'executeAction', actionId: 'youth_employment_program' });
        }
        advance(s, content, 1440 * 30);
        total +=
          DISTRICT_IDS.reduce((sum, id) => sum + s.districts[id]!.crimePressure, 0) /
          DISTRICT_IDS.length;
      }
      return total / seeds.length;
    };
    expect(avg(true)).toBeLessThan(avg(false));
  });
});

/* ------------------------------------------------------------------ *
 * Incident lifecycle
 * ------------------------------------------------------------------ */

describe('incident lifecycle', () => {
  it('escalates when ignored', () => {
    const s = fresh();
    const inc = spawn(s, 'major_pipe_burst', 'old_town', 'developing');
    const startSeverity = severityIndex(inc.severity);
    advance(s, content, 4320);
    expect(severityIndex(inc.severity)).toBeGreaterThan(startSeverity);
    expect(s.log.some((l) => l.kind === 'escalation')).toBe(true);
  });

  it('can be prevented while still developing', () => {
    const s = fresh();
    const inc = spawn(s, 'transformer_overload', 'industrial_belt', 'developing');
    let resolved = false;
    for (let i = 0; i < 8 && !resolved; i++) {
      applyCommand(s, content, {
        t: 'executeAction',
        actionId: 'dispatch_repair_crew',
        incidentId: inc.id,
      });
      advance(s, content, 30);
      resolved = inc.resolvedTick !== undefined;
      if (!resolved) delete s.flags['cooldown:dispatch_repair_crew'];
    }
    expect(resolved).toBe(true);
    expect(s.stats.incidentsPrevented).toBeGreaterThan(0);
  });

  it('stabilises rather than escalating when containment is high', () => {
    const s = fresh();
    const inc = spawn(s, 'major_pipe_burst', 'old_town', 'active');
    inc.containment = 0.95;
    advance(s, content, 4320);
    expect(inc.stabilised || inc.resolvedTick !== undefined).toBe(true);
  });

  it('leaves persistent effects when it burns out', () => {
    const s = fresh();
    const inc = spawn(s, 'major_pipe_burst', 'old_town', 'citywide');
    const mobilityBefore = s.systems.mobility.condition;
    advance(s, content, 10_000);
    expect(inc.resolvedTick).toBeDefined();
    expect(s.systems.mobility.condition).toBeLessThan(mobilityBefore);
    const entry = s.history.find((h) => h.incidentId === inc.id);
    expect(entry).toBeDefined();
    expect(entry!.persistentEffects.length).toBeGreaterThan(0);
  });

  it('leaves a persistent consequence even when resolved', () => {
    const s = fresh();
    const inc = spawn(s, 'water_contamination', 'riverside', 'active');
    const trustBefore = s.world.publicTrust;
    resolveIncident(s, content, inc, 'resolved');
    expect(s.world.publicTrust).toBeLessThan(trustBefore);
  });

  it('records actions, spend and outcome in the history', () => {
    const s = fresh();
    const inc = spawn(s, 'residential_fire', 'old_town', 'active');
    advance(s, content, 30);
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'dispatch_fire_units',
      incidentId: inc.id,
    });
    resolveIncident(s, content, inc, 'resolved');
    const entry = s.history.find((h) => h.incidentId === inc.id)!;
    expect(entry.actions.length).toBeGreaterThan(0);
    expect(entry.actions[0]!.actionId).toBe('dispatch_fire_units');
    expect(entry.spend).toBeGreaterThan(0);
    expect(entry.resolution).toBe('resolved');
  });

  it('applies a cooldown so the same event does not immediately recur', () => {
    const s = fresh();
    spawn(s, 'local_blackout', 'civic_centre', 'active');
    expect(s.cooldowns['local_blackout']).toBeGreaterThan(s.tick);
    const candidates = buildCandidates(s, content);
    expect(candidates.some((c) => c.template.id === 'local_blackout')).toBe(false);
  });

  it('dampens repetition of a recently seen template', () => {
    const s = fresh();
    const inc = spawn(s, 'burglary_spike', 'old_town', 'active');
    resolveIncident(s, content, inc, 'resolved');
    s.cooldowns['burglary_spike'] = 0;
    const candidate = scoreCandidate(
      s,
      content,
      content.templateById['burglary_spike']!,
      'old_town',
      2,
    );
    expect(candidate?.factors.some((f) => f.label === 'Recently occurred')).toBe(true);
  });

  it('never runs two of the same template concurrently', () => {
    const s = fresh();
    spawn(s, 'burglary_spike', 'old_town', 'active');
    s.cooldowns['burglary_spike'] = 0;
    const candidate = scoreCandidate(
      s,
      content,
      content.templateById['burglary_spike']!,
      'riverside',
      2,
    );
    expect(candidate).toBeNull();
  });

  it('gates templates on their required conditions', () => {
    const s = fresh();
    // Heat illness needs a heatwave.
    s.weather.current = 'clear';
    expect(
      scoreCandidate(s, content, content.templateById['heat_illness_surge']!, 'riverside', 14),
    ).toBeNull();
    s.weather.current = 'heatwave';
    expect(
      scoreCandidate(s, content, content.templateById['heat_illness_surge']!, 'riverside', 14),
    ).not.toBeNull();
  });

  it('weights weather-sensitive templates upward in matching weather', () => {
    const s = fresh();
    s.weather.current = 'heavy_rain';
    s.weather.intensity = 1;
    const wet = scoreCandidate(s, content, content.templateById['river_flood']!, 'riverside', 14)!;
    s.weather.current = 'storm';
    const storm = scoreCandidate(s, content, content.templateById['river_flood']!, 'riverside', 14)!;
    expect(storm.score).toBeGreaterThan(wet.score);
    expect(storm.factors.some((f) => f.label === 'Weather')).toBe(true);
  });

  it('weights district vulnerability so fires favour Old Town', () => {
    const s = fresh();
    const oldTown = scoreCandidate(s, content, content.templateById['residential_fire']!, 'old_town', 2)!;
    const uni = scoreCandidate(
      s,
      content,
      content.templateById['residential_fire']!,
      'university_heights',
      2,
    )!;
    expect(oldTown.score).toBeGreaterThan(uni.score);
  });

  it('sorts the queue by severity then escalation deadline', () => {
    const s = fresh();
    const a = spawn(s, 'burglary_spike', 'old_town', 'developing');
    const b = spawn(s, 'residential_fire', 'riverside', 'critical');
    const c = spawn(s, 'signal_failure', 'civic_centre', 'active');
    const sorted = sortIncidents(s, [a, c, b]);
    expect(sorted[0]!.id).toBe(b.id);
    expect(sorted[1]!.id).toBe(c.id);
    expect(sorted[2]!.id).toBe(a.id);
  });

  it('improves diagnostic confidence over time', () => {
    const s = fresh();
    const inc = spawn(s, 'water_contamination', 'riverside', 'active');
    const before = inc.confidence;
    advance(s, content, 1000);
    expect(inc.confidence).toBeGreaterThan(before);
    expect(inc.confidence).toBeLessThanOrEqual(0.98);
  });

  it('reopens a closed road once the incident ends', () => {
    const s = fresh();
    const inc = spawn(s, 'major_pipe_burst', 'civic_centre', 'critical');
    const edge = inc.target.roadEdgeId!;
    expect(s.flags[`closed:${edge}`]).toBeGreaterThan(s.tick);
    resolveIncident(s, content, inc, 'resolved');
    expect(s.flags[`closed:${edge}`]).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ *
 * Actions
 * ------------------------------------------------------------------ */

describe('action validation', () => {
  it('refuses an action the city cannot afford', () => {
    const s = fresh();
    s.world.treasury = 10;
    const result = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'upgrade_substation',
      buildingId: 'main_substation',
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Costs|treasury/i);
  });

  it('charges the treasury and records the spend', () => {
    const s = fresh();
    const inc = spawn(s, 'local_blackout', 'civic_centre', 'active');
    // Measure after the spawn, since the incident itself carries a cost.
    const before = s.world.treasury;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'dispatch_repair_crew',
      incidentId: inc.id,
    });
    const cost = content.actionById['dispatch_repair_crew']!.cost;
    expect(s.world.treasury).toBeCloseTo(before - cost, 1);
    expect(s.stats.totalSpend).toBeGreaterThanOrEqual(cost);
    expect(inc.spend).toBe(cost);
  });

  it('lets an emergency action draw on the reserve', () => {
    const s = fresh();
    s.world.treasury = 20;
    s.world.emergencyReserve = 400;
    const inc = spawn(s, 'industrial_fire', 'industrial_belt', 'critical');
    const result = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'request_regional_fire_support',
      incidentId: inc.id,
    });
    expect(result.ok).toBe(true);
    expect(s.world.emergencyReserve).toBeLessThan(400);
  });

  it('defers delayed actions into a work order and applies them on completion', () => {
    const s = fresh();
    s.world.treasury = 1200;
    const result = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'grid_redundancy_upgrade',
      districtId: 'industrial_belt',
    });
    expect(result.ok).toBe(true);
    expect(s.workOrders).toHaveLength(1);
    const redundancyBefore = s.systems.electricity.redundancy;
    advance(s, content, content.actionById['grid_redundancy_upgrade']!.delayMinutes + 10);
    expect(s.workOrders).toHaveLength(0);
    expect(s.systems.electricity.redundancy).toBeGreaterThan(redundancyBefore);
  });

  it('cancels a work order and frees the upgrade slot', () => {
    const s = fresh();
    s.world.treasury = 1200;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'flood_barriers',
      districtId: 'riverside',
    });
    const id = s.workOrders[0]!.id;
    expect(applyCommand(s, content, { t: 'cancelWorkOrder', workOrderId: id }).ok).toBe(true);
    expect(s.workOrders).toHaveLength(0);
    const retry = actionAvailability(
      s,
      content,
      content.actionById['flood_barriers']!,
      undefined,
      'riverside',
    );
    expect(retry.available).toBe(true);
  });

  it('blocks a one-time upgrade from being bought twice for the same target', () => {
    const s = fresh();
    s.world.treasury = 3000;
    applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'upgrade_substation',
      buildingId: 'main_substation',
    });
    advance(s, content, content.actionById['upgrade_substation']!.delayMinutes + 10);
    const second = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'upgrade_substation',
      buildingId: 'main_substation',
    });
    expect(second.ok).toBe(false);
    expect(second.reason).toContain('Already');
  });

  it('enforces crew capacity', () => {
    const s = fresh();
    s.world.treasury = 4000;
    s.systems.water.staffing = 5; // Very few crews.
    let failures = 0;
    for (let i = 0; i < 8; i++) {
      const r = applyCommand(s, content, {
        t: 'executeAction',
        actionId: 'replace_pipe_section',
        districtId: 'old_town',
        buildingId: `stub_${i}`,
      });
      if (!r.ok && r.reason?.includes('crews')) failures += 1;
    }
    expect(failures).toBeGreaterThan(0);
  });

  it('enforces cooldowns', () => {
    const s = fresh();
    s.world.treasury = 2000;
    const first = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'emergency_power_purchase',
    });
    expect(first.ok).toBe(true);
    const second = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'emergency_power_purchase',
    });
    expect(second.ok).toBe(false);
    expect(second.reason).toContain('cooldown');
  });

  it('restricts protest-only actions to assemblies', () => {
    const s = fresh();
    const fire = spawn(s, 'residential_fire', 'old_town', 'active');
    const r = applyCommand(s, content, {
      t: 'executeAction',
      actionId: 'negotiate_protest',
      incidentId: fire.id,
    });
    expect(r.ok).toBe(false);
    expect(r.reason).toContain('Not applicable');
  });

  it('toggles a policy on and off', () => {
    const s = fresh();
    applyCommand(s, content, { t: 'enactPolicy', policyId: 'community_policing' });
    expect(s.policies['community_policing']).toBeDefined();
    const again = applyCommand(s, content, { t: 'enactPolicy', policyId: 'community_policing' });
    expect(again.ok).toBe(false);
    expect(applyCommand(s, content, { t: 'repealPolicy', policyId: 'community_policing' }).ok).toBe(true);
    expect(s.policies['community_policing']).toBeUndefined();
  });

  it('applies policy upkeep daily', () => {
    const s = fresh();
    applyCommand(s, content, { t: 'enactPolicy', policyId: 'police_training_program' });
    const after = s.law.training;
    advance(s, content, 1440 * 5);
    expect(s.law.training).toBeGreaterThanOrEqual(after - 1);
    // The daily cost shows up in the ledger.
    expect(s.budget.ledger.some((r) => r.policies > 0)).toBe(true);
  });

  it('records every response outcome on the incident', () => {
    const s = fresh();
    const inc = spawn(s, 'signal_failure', 'civic_centre', 'active');
    applyCommand(s, content, { t: 'executeAction', actionId: 'retime_signals', incidentId: inc.id });
    expect(inc.responses).toHaveLength(1);
    expect(['resolved', 'reduced', 'no_effect', 'pending']).toContain(inc.responses[0]!.outcome);
  });
});

/* ------------------------------------------------------------------ *
 * Trust, crime and budget models
 * ------------------------------------------------------------------ */

describe('trust model', () => {
  it('falls faster than it recovers', () => {
    const dropping = fresh();
    const rising = fresh();
    // Force a large gap in each direction, then measure one evaluation tick.
    dropping.world.publicTrust = 90;
    rising.world.publicTrust = 10;
    const dTarget = trustBreakdown(dropping).target;
    const rTarget = trustBreakdown(rising).target;
    expect(dTarget).toBeLessThan(90);
    expect(rTarget).toBeGreaterThan(10);
    advance(dropping, content, 10);
    advance(rising, content, 10);
    const fall = 90 - dropping.world.publicTrust;
    const rise = rising.world.publicTrust - 10;
    // Normalise by the size of the gap each was closing.
    expect(fall / (90 - dTarget)).toBeGreaterThan(rise / (rTarget - 10));
  });

  it('varies by district', () => {
    const s = fresh();
    s.districts.old_town!.outage = 90;
    s.districts.old_town!.waste = 90;
    advance(s, content, 1440 * 4);
    const values = DISTRICT_IDS.map((id) => s.districts[id]!.trust);
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(2);
  });

  it('rewards transparency', () => {
    const withBriefing = fresh();
    const without = fresh();
    const a = spawn(withBriefing, 'document_leak', 'civic_centre', 'active');
    applyCommand(withBriefing, content, {
      t: 'executeAction',
      actionId: 'publish_records',
      incidentId: a.id,
    });
    spawn(without, 'document_leak', 'civic_centre', 'active');
    advance(withBriefing, content, 200);
    advance(without, content, 200);
    expect(withBriefing.world.transparency).toBeGreaterThan(without.world.transparency);
    expect(withBriefing.world.communicationCredibility).toBeGreaterThan(
      without.world.communicationCredibility,
    );
  });

  it('penalises unfair treatment between districts', () => {
    const s = fresh();
    // Starve one district only.
    s.districts.industrial_belt!.outage = 95;
    s.districts.industrial_belt!.waste = 95;
    s.districts.industrial_belt!.trust = 5;
    const breakdown = trustBreakdown(s);
    expect(breakdown.fairness).toBeLessThan(80);
  });
});

describe('crime model', () => {
  it('depends on multiple social and service variables', () => {
    const s = fresh();
    const base = crimeBreakdown(s, 'old_town', content);
    s.districts.old_town!.unemployment = 40;
    const hardship = crimeBreakdown(s, 'old_town', content);
    expect(hardship.hardship).toBeGreaterThan(base.hardship);
    expect(hardship.target).toBeGreaterThan(base.target);

    s.districts.old_town!.unemployment = base.hardship;
    s.districts.old_town!.darkness = 95;
    const opportunity = crimeBreakdown(s, 'old_town', content);
    expect(opportunity.opportunity).toBeGreaterThan(base.opportunity);

    s.law.organisedCrimeInfluence = 80;
    expect(crimeBreakdown(s, 'old_town', content).organised).toBeGreaterThan(base.organised);
  });

  it('separates patrol suppression from prevention', () => {
    const s = fresh();
    const before = crimeBreakdown(s, 'old_town', content);
    s.districts.old_town!.patrolCoverage = 95;
    const patrolled = crimeBreakdown(s, 'old_town', content);
    expect(patrolled.suppression).toBeGreaterThan(before.suppression);
    expect(patrolled.target).toBeLessThan(before.target);
    // But hardship and opportunity, the root causes, are untouched.
    expect(patrolled.hardship).toBeCloseTo(before.hardship, 5);
    expect(patrolled.opportunity).toBeCloseTo(before.opportunity, 5);
  });

  it('makes patrol coverage zero-sum across districts', () => {
    const s = fresh();
    applyCommand(s, content, { t: 'setPatrolShare', districtId: 'old_town', value: 0.6 });
    applyCommand(s, content, { t: 'setPatrolShare', districtId: 'riverside', value: 0.05 });
    advance(s, content, 1440);
    expect(s.districts.old_town!.patrolCoverage).toBeGreaterThan(
      s.districts.riverside!.patrolCoverage,
    );
  });

  it('raises misconduct risk when training is weak and deployment is intense', () => {
    const trained = fresh();
    const untrained = fresh();
    trained.law.training = 95;
    untrained.law.training = 10;
    for (const s of [trained, untrained]) {
      for (const id of DISTRICT_IDS) s.districts[id]!.disorder = 70;
      advance(s, content, 1440 * 6);
    }
    expect(untrained.law.misconductRisk).toBeGreaterThan(trained.law.misconductRisk);
  });

  it('links organised crime to contracts and utilities', () => {
    const contractInfiltration = content.templateById['contract_infiltration']!;
    expect(contractInfiltration.content.tags).toContain('organised');
    expect(contractInfiltration.content.affectedSystems).toContain('governance');
    const theft = content.templateById['power_theft_network']!;
    expect(theft.content.tags).toContain('organised');
    expect(theft.content.affectedSystems).toContain('electricity');
    // And an infiltrated contract degrades the waste service.
    const s = fresh();
    spawn(s, 'contract_infiltration', 'industrial_belt', 'critical');
    const before = s.law.organisedCrimeInfluence;
    advance(s, content, 1440);
    expect(s.law.organisedCrimeInfluence).toBeGreaterThan(before);
  });

  it('lets a cyber incident degrade real infrastructure', () => {
    const s = fresh();
    s.law.cyberReadiness = 30;
    const before = s.districts.civic_centre!.congestion;
    spawn(s, 'traffic_cyberattack', 'civic_centre', 'active');
    expect(s.systems.mobility.disruption).toBeGreaterThan(0);
    advance(s, content, 300);
    expect(s.districts.civic_centre!.congestion).toBeGreaterThan(before);
  });

  it('increases reporting when trust is high', () => {
    const trusted = fresh();
    const distrusted = fresh();
    trusted.world.publicTrust = 92;
    trusted.law.communityRelations = 92;
    distrusted.world.publicTrust = 12;
    distrusted.law.communityRelations = 12;
    advance(trusted, content, 1440 * 3);
    advance(distrusted, content, 1440 * 3);
    expect(trusted.law.reportingRate).toBeGreaterThan(distrusted.law.reportingRate);
  });
});

describe('budget model', () => {
  it('projects seven days ahead including committed work orders', async () => {
    const { projectWeek } = await import('./economy');
    const s = fresh();
    s.world.treasury = 1500;
    applyCommand(s, content, { t: 'executeAction', actionId: 'flood_barriers', districtId: 'riverside' });
    const week = projectWeek(s, content);
    expect(week).toHaveLength(7);
    expect(week.every((d) => Number.isFinite(d.closing))).toBe(true);
  });

  it('reduces revenue when reliability and safety collapse', async () => {
    const { projectDaily } = await import('./economy');
    const healthy = fresh();
    const broken = fresh();
    for (const id of DISTRICT_IDS) {
      broken.districts[id]!.commercialActivity = 5;
      broken.districts[id]!.crimePressure = 95;
    }
    broken.systems.electricity.serviceQuality = 5;
    broken.systems.mobility.serviceQuality = 5;
    broken.world.unemployment = 40;
    expect(projectDaily(broken, content).revenue).toBeLessThan(
      projectDaily(healthy, content).revenue,
    );
  });

  it('capitalises unpaid costs into debt rather than going negative forever', () => {
    const s = fresh();
    s.world.treasury = 0;
    // Zero the tax base outright so expenditure genuinely cannot be covered.
    s.budget.taxModifier = 0;
    s.budget.maintenanceSpend = 30;
    advance(s, content, 1440 * 6);
    expect(s.world.treasury).toBeGreaterThanOrEqual(0);
    expect(s.world.debt).toBeGreaterThan(content.world.debt);
    expect(s.stats.daysInsolvent).toBeGreaterThan(0);
  });

  it('ends the tenure after sustained insolvency', () => {
    const s = fresh();
    s.world.treasury = 0;
    s.stats.daysInsolvent = 21;
    advance(s, content, 20);
    expect(s.end?.reason).toBe('insolvency');
  });

  it('does not end the tenure over one bad day', () => {
    const s = fresh();
    s.world.treasury = 0;
    s.world.dailyRevenue = 0;
    for (const id of DISTRICT_IDS) s.districts[id]!.commercialActivity = 0;
    s.budget.maintenanceSpend = 40;
    advance(s, content, 1440 * 3);
    expect(s.end).toBeUndefined();
  });

  it('makes bonds trade present cash for future constraint', () => {
    const s = fresh();
    const before = { treasury: s.world.treasury, debt: s.world.debt, rate: s.world.interestRate };
    applyCommand(s, content, { t: 'executeAction', actionId: 'issue_municipal_bonds' });
    advance(s, content, content.actionById['issue_municipal_bonds']!.delayMinutes + 10);
    expect(s.world.treasury).toBeGreaterThan(before.treasury);
    expect(s.world.debt).toBeGreaterThan(before.debt);
    expect(s.world.interestRate).toBeGreaterThan(before.rate);
  });
});

/* ------------------------------------------------------------------ *
 * Divergent cities
 * ------------------------------------------------------------------ */

describe('divergent outcomes', () => {
  it('an authoritarian strategy produces order at the cost of liberty', () => {
    const s = fresh();
    s.world.treasury = 6000;
    s.world.councilSupport = 90;
    const rotation = [...DISTRICT_IDS];
    for (let day = 0; day < 12; day++) {
      const district = rotation[day % rotation.length]!;
      for (const id of DISTRICT_IDS) s.districts[id]!.disorder = 40;
      const inc = spawn(s, 'public_disorder', district, 'critical');
      applyCommand(s, content, { t: 'executeAction', actionId: 'temporary_curfew', incidentId: inc.id });
      applyCommand(s, content, { t: 'executeAction', actionId: 'increase_patrols', districtId: district });
      advance(s, content, 1440);
      resolveIncident(s, content, inc, 'stabilised');
      s.cooldowns['public_disorder'] = 0;
      s.incidents = s.incidents.filter((i) => i.id !== inc.id);
    }
    expect(s.world.civilLiberties).toBeLessThan(45);
    // Declaring the same power in a new district is a new use; re-declaring it in
    // the same district extends the existing one rather than double-billing.
    expect(s.stats.emergencyPowersUsed).toBeGreaterThanOrEqual(5);
    expect(s.law.fatigue).toBeGreaterThan(40);
    expect(s.law.misconductRisk).toBeGreaterThan(25);
  });

  it('a preventive strategy produces resilience without a liberty cost', () => {
    const s = fresh();
    s.world.treasury = 4000;
    applyCommand(s, content, { t: 'enactPolicy', policyId: 'community_policing' });
    applyCommand(s, content, { t: 'enactPolicy', policyId: 'youth_employment_program' });
    applyCommand(s, content, { t: 'enactPolicy', policyId: 'preventive_maintenance_drive' });
    applyCommand(s, content, { t: 'setMaintenanceSpend', value: 24 });
    advance(s, content, 1440 * 30);
    expect(s.world.civilLiberties).toBeGreaterThan(70);
    expect(s.stats.emergencyPowersUsed).toBe(0);
    expect(s.metrics.resilience).toBeGreaterThan(40);
  });

  it('different policy strategies produce materially different cities', () => {
    const authoritarian = fresh({ seed: 555 });
    const preventive = fresh({ seed: 555 });
    authoritarian.world.treasury = 3000;
    preventive.world.treasury = 3000;
    applyCommand(preventive, content, { t: 'enactPolicy', policyId: 'community_policing' });
    applyCommand(preventive, content, { t: 'enactPolicy', policyId: 'body_camera_policy' });
    applyCommand(preventive, content, { t: 'enactPolicy', policyId: 'public_order_protocol' });
    advance(authoritarian, content, 1440 * 25);
    advance(preventive, content, 1440 * 25);
    expect(preventive.law.misconductRisk).toBeLessThan(authoritarian.law.misconductRisk);
    expect(preventive.world.civilLiberties).toBeGreaterThanOrEqual(authoritarian.world.civilLiberties);
    expect(preventive.metrics.publicSafety).not.toBe(authoritarian.metrics.publicSafety);
  });

  it('reports twelve independent metrics rather than one score', () => {
    const s = fresh();
    advance(s, content, 1440 * 8);
    const values = Object.values(s.metrics);
    expect(values).toHaveLength(12);
    expect(new Set(values.map((v) => Math.round(v))).size).toBeGreaterThan(4);
    expect(s.stats.metricHistory.length).toBeGreaterThan(5);
  });
});

/* ------------------------------------------------------------------ *
 * No-UI operation
 * ------------------------------------------------------------------ */

describe('engine runs without any UI', () => {
  it('generates, escalates and resolves incidents autonomously', () => {
    const s = fresh({ difficulty: 'hard' });
    advance(s, content, 1440 * 60);
    expect(s.stats.incidentsDetected).toBeGreaterThan(5);
    expect(s.stats.incidentsEscalated).toBeGreaterThan(0);
    // Some resolve on their own by burning out; the history records them.
    expect(s.history.length).toBeGreaterThan(3);
    expect(s.history.every((h) => h.resolvedTick !== undefined || h.detectedTick <= s.tick)).toBe(true);
  });

  it('exercises every incident category over a long autonomous run', () => {
    const seen = new Set<string>();
    for (const seed of [1, 7, 13, 21, 34, 55]) {
      const s = fresh({ seed, difficulty: 'hard' });
      advance(s, content, 1440 * 120);
      for (const h of s.history) seen.add(h.category);
      for (const i of s.incidents) seen.add(i.category);
    }
    // Not every category will appear in every run, but most must.
    expect(seen.size).toBeGreaterThanOrEqual(6);
  });

  it('surfaces the cause of an incident in the log', () => {
    const s = fresh({ difficulty: 'hard' });
    advance(s, content, 1440 * 30);
    const incidentLogs = s.log.filter((l) => l.kind === 'incident');
    expect(incidentLogs.length).toBeGreaterThan(0);
    expect(incidentLogs.some((l) => l.text.includes('Driven by'))).toBe(true);
  });

  it('keeps updateIncidents pure of rendering concerns', () => {
    const s = fresh();
    const inc = spawn(s, 'signal_failure', 'civic_centre', 'active');
    const events = updateIncidents(s, content);
    expect(Array.isArray(events)).toBe(true);
    expect(inc.affectedSystems.length).toBeGreaterThan(0);
  });
});
