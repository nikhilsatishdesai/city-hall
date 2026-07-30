import { beforeAll, describe, expect, it } from 'vitest';
import { compileContent, type GameContent } from '@/data/loaders';
import { createSimState, DISTRICT_IDS, SYSTEM_IDS } from './state';
import { advance, applyCommand, cloneState, seedCrisisStart } from './engine';
import { createRng, nextFloat, nextInt, pickWeighted, shuffled } from './prng';
import { conditionFactor, effectiveCapacity, loadRatio, staffingFactor } from './systems';
import type { SimState } from './types';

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

describe('seeded PRNG', () => {
  it('is repeatable for the same seed', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const seqA = Array.from({ length: 200 }, () => nextFloat(a));
    const seqB = Array.from({ length: 200 }, () => nextFloat(b));
    expect(seqA).toEqual(seqB);
  });

  it('differs for different seeds', () => {
    const a = createRng(1);
    const b = createRng(2);
    const seqA = Array.from({ length: 50 }, () => nextFloat(a));
    const seqB = Array.from({ length: 50 }, () => nextFloat(b));
    expect(seqA).not.toEqual(seqB);
  });

  it('produces values in [0,1)', () => {
    const rng = createRng(99);
    for (let i = 0; i < 5000; i++) {
      const v = nextFloat(rng);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('has a roughly uniform distribution', () => {
    const rng = createRng(7);
    const buckets = new Array(10).fill(0);
    const n = 100_000;
    for (let i = 0; i < n; i++) buckets[Math.floor(nextFloat(rng) * 10)]! += 1;
    for (const b of buckets) {
      expect(b).toBeGreaterThan(n / 10 * 0.9);
      expect(b).toBeLessThan((n / 10) * 1.1);
    }
  });

  it('weights weighted picks correctly', () => {
    const rng = createRng(31);
    const items = ['a', 'b'];
    let aCount = 0;
    for (let i = 0; i < 20_000; i++) {
      if (pickWeighted(rng, items, (x) => (x === 'a' ? 3 : 1)) === 'a') aCount += 1;
    }
    expect(aCount / 20_000).toBeGreaterThan(0.72);
    expect(aCount / 20_000).toBeLessThan(0.78);
  });

  it('shuffles without losing or duplicating members', () => {
    const rng = createRng(5);
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = shuffled(rng, input);
    expect(out.slice().sort((x, y) => x - y)).toEqual(input);
    expect(nextInt(rng, 3, 3)).toBe(3);
  });
});

describe('determinism', () => {
  it('two runs with the same seed produce identical state after 5000 ticks', () => {
    const a = fresh();
    const b = fresh();
    advance(a, content, 5000);
    advance(b, content, 5000);
    expect(a.tick).toBe(b.tick);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('batching ticks differently gives the same result', () => {
    const a = fresh();
    const b = fresh();
    advance(a, content, 3000);
    for (let i = 0; i < 30; i++) advance(b, content, 100);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('the same commands at the same ticks give the same result', () => {
    const run = (): SimState => {
      const s = fresh();
      advance(s, content, 600);
      applyCommand(s, content, { t: 'setMaintenanceSpend', value: 14 });
      advance(s, content, 600);
      applyCommand(s, content, { t: 'executeAction', actionId: 'community_policing' });
      advance(s, content, 1200);
      applyCommand(s, content, { t: 'setAllocation', systemId: 'electricity', value: 1.2 });
      advance(s, content, 1800);
      return s;
    };
    expect(JSON.stringify(run())).toEqual(JSON.stringify(run()));
  });

  it('different seeds diverge', () => {
    const a = fresh({ seed: 111 });
    const b = fresh({ seed: 222 });
    advance(a, content, 6000);
    advance(b, content, 6000);
    expect(JSON.stringify(a)).not.toEqual(JSON.stringify(b));
  });

  it('continues deterministically from a serialised snapshot', () => {
    const a = fresh();
    advance(a, content, 2500);
    const snapshot = JSON.parse(JSON.stringify(a)) as SimState;
    advance(a, content, 2500);
    advance(snapshot, content, 2500);
    expect(JSON.stringify(snapshot)).toEqual(JSON.stringify(a));
  });

  it('never calls Math.random from the engine', () => {
    const original = Math.random;
    let calls = 0;
    Math.random = () => {
      calls += 1;
      return original();
    };
    try {
      const s = fresh();
      advance(s, content, 3000);
    } finally {
      Math.random = original;
    }
    expect(calls).toBe(0);
  });
});

describe('effective capacity', () => {
  it('falls when condition falls', () => {
    const s = fresh();
    const before = effectiveCapacity(s.systems.electricity);
    s.systems.electricity.condition = 20;
    expect(effectiveCapacity(s.systems.electricity)).toBeLessThan(before);
  });

  it('falls when staffing falls', () => {
    const s = fresh();
    const before = effectiveCapacity(s.systems.water);
    s.systems.water.staffing = 15;
    expect(effectiveCapacity(s.systems.water)).toBeLessThan(before);
  });

  it('goes to zero under total disruption', () => {
    const s = fresh();
    s.systems.mobility.disruption = 1;
    expect(effectiveCapacity(s.systems.mobility)).toBe(0);
  });

  it('rises with an upgrade', () => {
    const s = fresh();
    const before = effectiveCapacity(s.systems.health);
    s.systems.health.upgradeBonus = 12;
    expect(effectiveCapacity(s.systems.health)).toBeGreaterThan(before);
  });

  it('keeps the condition and staffing factors inside the documented bands', () => {
    // The data model doc specifies condition 0.45-1.05 and staffing 0.55-1.05.
    for (const v of [0, 25, 50, 75, 100]) {
      expect(conditionFactor(v)).toBeGreaterThanOrEqual(0.45);
      expect(conditionFactor(v)).toBeLessThanOrEqual(1.05);
      expect(staffingFactor(v)).toBeGreaterThanOrEqual(0.55);
      expect(staffingFactor(v)).toBeLessThanOrEqual(1.05);
    }
    expect(conditionFactor(0)).toBeCloseTo(0.45, 5);
    expect(conditionFactor(100)).toBeCloseTo(1.05, 5);
    expect(staffingFactor(0)).toBeCloseTo(0.55, 5);
    expect(staffingFactor(100)).toBeCloseTo(1.05, 5);
  });

  it('leaves a healthy city with real headroom above demand', () => {
    // Without an engineering margin every network would start overloaded and
    // degradation would have nothing to eat into.
    const s = fresh();
    for (const id of SYSTEM_IDS) {
      const sys = s.systems[id]!;
      expect(loadRatio(sys), `${id} start load`).toBeLessThan(1);
    }
  });
});

describe('running simulation', () => {
  it('all eight systems change over time', () => {
    const s = fresh();
    const before = SYSTEM_IDS.map((id) => s.systems[id]!.serviceQuality);
    advance(s, content, 4320);
    const after = SYSTEM_IDS.map((id) => s.systems[id]!.serviceQuality);
    for (let i = 0; i < before.length; i++) {
      expect(after[i]).not.toBe(before[i]);
    }
  });

  it('produces district-level service differences', () => {
    const s = fresh();
    advance(s, content, 4320);
    const values = DISTRICT_IDS.map((d) =>
      (s.districts[d]!.service.electricity + s.districts[d]!.service.water) / 2,
    );
    expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(1.5);
  });

  it('keeps every 0-100 quantity inside range over a long run', () => {
    const s = fresh({ difficulty: 'unforgiving' });
    advance(s, content, 30_000);
    for (const id of SYSTEM_IDS) {
      const sys = s.systems[id]!;
      for (const key of ['condition', 'staffing', 'coverage', 'reserve', 'maintenanceBacklog', 'serviceQuality'] as const) {
        expect(sys[key], `${id}.${key}`).toBeGreaterThanOrEqual(0);
        expect(sys[key], `${id}.${key}`).toBeLessThanOrEqual(100);
      }
      expect(sys.disruption).toBeGreaterThanOrEqual(0);
      expect(sys.disruption).toBeLessThanOrEqual(1);
    }
    for (const d of DISTRICT_IDS) {
      const dist = s.districts[d]!;
      for (const key of ['trust', 'crimePressure', 'disorder', 'grievance', 'outage', 'flooding', 'waste', 'pollution', 'darkness', 'congestion', 'hospitalPressure', 'commercialActivity', 'unemployment'] as const) {
        expect(dist[key], `${d}.${key}`).toBeGreaterThanOrEqual(0);
        expect(dist[key], `${d}.${key}`).toBeLessThanOrEqual(100);
      }
    }
    expect(s.world.publicTrust).toBeGreaterThanOrEqual(0);
    expect(s.world.publicTrust).toBeLessThanOrEqual(100);
    expect(s.world.civilLiberties).toBeGreaterThanOrEqual(0);
    expect(s.world.civilLiberties).toBeLessThanOrEqual(100);
    expect(Number.isFinite(s.world.treasury)).toBe(true);
    expect(s.world.debt).toBeGreaterThanOrEqual(0);
  });

  it('produces no NaN anywhere after a long unforgiving run', () => {
    const s = fresh({ difficulty: 'unforgiving' });
    advance(s, content, 20_000);
    expect(JSON.stringify(s)).not.toContain('null');
    const walk = (value: unknown, path: string): void => {
      if (typeof value === 'number') {
        expect(Number.isFinite(value), `${path} = ${value}`).toBe(true);
      } else if (Array.isArray(value)) {
        value.forEach((v, i) => walk(v, `${path}[${i}]`));
      } else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`);
      }
    };
    walk(s, 'state');
  });

  it('updates the budget ledger daily', () => {
    const s = fresh();
    advance(s, content, 1440 * 4);
    expect(s.budget.ledger.length).toBeGreaterThanOrEqual(3);
    const last = s.budget.ledger[s.budget.ledger.length - 1]!;
    expect(Number.isFinite(last.revenue)).toBe(true);
    expect(Number.isFinite(last.net)).toBe(true);
  });

  it('increases maintenance backlog when maintenance is unfunded', () => {
    const s = fresh();
    applyCommand(s, content, { t: 'setMaintenanceSpend', value: 0 });
    const before = s.systems.water.maintenanceBacklog;
    advance(s, content, 1440 * 8);
    expect(s.systems.water.maintenanceBacklog).toBeGreaterThan(before);
  });

  it('reduces maintenance backlog when maintenance is well funded', () => {
    const s = fresh();
    applyCommand(s, content, { t: 'setMaintenanceSpend', value: 34 });
    const before = s.systems.water.maintenanceBacklog;
    advance(s, content, 1440 * 8);
    expect(s.systems.water.maintenanceBacklog).toBeLessThan(before);
  });

  it('speeds do not change outcomes — only how fast they arrive', () => {
    // Speed is a presentation concern: the engine only ever advances whole
    // minutes, so a fixed number of ticks must give a fixed result.
    const a = fresh();
    const b = fresh();
    applyCommand(a, content, { t: 'setSpeed', speed: 1 });
    applyCommand(b, content, { t: 'setSpeed', speed: 4 });
    advance(a, content, 2000);
    advance(b, content, 2000);
    a.speed = 0;
    b.speed = 0;
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('generates incidents from conditions without any UI', () => {
    const s = fresh();
    advance(s, content, 1440 * 6);
    expect(s.stats.incidentsDetected).toBeGreaterThan(0);
    expect(s.log.some((l) => l.kind === 'incident')).toBe(true);
  });

  it('reaches the first developing incident within a plausible window', () => {
    // Balancing target: the first incident should usually appear within a few
    // in-game hours at Standard difficulty.
    const firstTicks: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const s = fresh({ seed });
      let ticks = 0;
      while (s.stats.incidentsDetected === 0 && ticks < 1440) {
        advance(s, content, 30);
        ticks += 30;
      }
      firstTicks.push(ticks);
    }
    const avg = firstTicks.reduce((a, b) => a + b, 0) / firstTicks.length;
    expect(avg).toBeGreaterThan(30);
    expect(avg).toBeLessThan(600);
  });

  it('keeps concurrent incidents within a manageable band', () => {
    const s = fresh();
    let peak = 0;
    for (let i = 0; i < 60; i++) {
      advance(s, content, 720);
      peak = Math.max(peak, s.incidents.filter((x) => x.resolvedTick === undefined).length);
    }
    expect(peak).toBeLessThanOrEqual(6);
  });

  it('clones state without shared references', () => {
    const s = fresh();
    const c = cloneState(s);
    c.world.treasury = -999;
    c.districts.old_town!.trust = 1;
    expect(s.world.treasury).not.toBe(-999);
    expect(s.districts.old_town!.trust).not.toBe(1);
  });
});

describe('game modes', () => {
  it('crisis start begins with live interconnected pressure', () => {
    const s = createSimState(content, { mode: 'crisis', difficulty: 'standard', seed: 4242 });
    seedCrisisStart(s, content);
    expect(s.incidents.filter((i) => i.resolvedTick === undefined).length).toBeGreaterThanOrEqual(2);
    expect(s.riskMods.length).toBeGreaterThan(0);
    expect(s.world.treasury).toBeLessThan(content.world.treasury);
  });

  it('four-year term has an end tick and completes', () => {
    const s = createSimState(content, { mode: 'term', difficulty: 'civic', seed: 5 });
    expect(s.termEndTick).toBeDefined();
    s.tick = s.termEndTick! - 5;
    advance(s, content, 20);
    expect(s.end?.reason).toBe('term_complete');
  });

  it('custom city honours its parameters', () => {
    const s = createSimState(content, {
      mode: 'custom',
      difficulty: 'standard',
      custom: {
        seed: 777,
        infrastructureCondition: 35,
        startingBudget: 400,
        unemployment: 26,
        publicTrust: 30,
        crimePressure: 60,
        disasterFrequency: 2,
      },
    });
    expect(s.seed).toBe(777);
    expect(s.world.treasury).toBeLessThan(600);
    expect(s.world.publicTrust).toBeLessThanOrEqual(31);
    expect(s.systems.electricity.condition).toBeLessThan(50);
    expect(s.riskMods.some((m) => m.mul === 2)).toBe(true);
  });

  it('difficulty changes pressure rather than cheating', () => {
    const civic = createSimState(content, { mode: 'endless', difficulty: 'civic', seed: 9 });
    const hard = createSimState(content, { mode: 'endless', difficulty: 'unforgiving', seed: 9 });
    expect(civic.systems.electricity.condition).toBeGreaterThan(hard.systems.electricity.condition);
    expect(civic.world.emergencyReserve).toBeGreaterThan(hard.world.emergencyReserve);
    advance(civic, content, 1440 * 20);
    advance(hard, content, 1440 * 20);
    expect(hard.stats.incidentsDetected).toBeGreaterThanOrEqual(civic.stats.incidentsDetected);
  });
});

describe('load and demand', () => {
  it('load ratio responds to demand and capacity', () => {
    const s = fresh();
    const sys = s.systems.electricity;
    sys.demand = 40;
    const low = loadRatio(sys);
    sys.demand = 90;
    expect(loadRatio(sys)).toBeGreaterThan(low);
  });

  it('demand follows the time of day', () => {
    const s = fresh();
    // Start 06:00; run to the evening peak.
    advance(s, content, 12 * 60);
    const evening = s.systems.mobility.demand;
    advance(s, content, 8 * 60);
    const night = s.systems.mobility.demand;
    expect(evening).toBeGreaterThan(night);
  });
});
