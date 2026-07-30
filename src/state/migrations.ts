/**
 * Save migrations.
 *
 * Each step upgrades one schema version to the next. A save from a version we
 * cannot reach returns null so the UI can explain the problem instead of loading
 * a half-valid city.
 */
import { SCHEMA_VERSION, SYSTEM_IDS, DISTRICT_IDS } from '@/simulation/state';
import type { SimState } from '@/simulation/types';

/** A save whose shape has not been verified yet. */
export type UnknownSave = Record<string, unknown>;

type Migration = (save: UnknownSave) => UnknownSave;

/**
 * Migrations keyed by the version they upgrade *from*.
 * Versions 1 and 2 predate the split of cascade disruption out of incident
 * disruption, so they synthesise the new field.
 */
const MIGRATIONS: Record<number, Migration> = {
  1: (save) => {
    // v1 -> v2: districts gained an explicit patrol share.
    const districts = save['districts'] as Record<string, Record<string, unknown>> | undefined;
    if (districts) {
      for (const id of DISTRICT_IDS) {
        const d = districts[id];
        if (d && typeof d['patrolShare'] !== 'number') d['patrolShare'] = 0.2;
      }
    }
    save['schemaVersion'] = 2;
    return save;
  },
  2: (save) => {
    // v2 -> v3: cascade disruption became a separate field from incident disruption.
    const systems = save['systems'] as Record<string, Record<string, unknown>> | undefined;
    if (systems) {
      for (const id of SYSTEM_IDS) {
        const s = systems[id];
        if (!s) continue;
        if (typeof s['dependencyDisruption'] !== 'number') s['dependencyDisruption'] = 0;
      }
    }
    save['schemaVersion'] = 3;
    return save;
  },
};

/** Fields that must exist for a save to be usable at all. */
const REQUIRED_TOP_LEVEL = [
  'tick',
  'seed',
  'rng',
  'mode',
  'difficulty',
  'systems',
  'districts',
  'buildings',
  'world',
  'law',
  'weather',
] as const;

function looksLikeSimState(save: UnknownSave): boolean {
  for (const key of REQUIRED_TOP_LEVEL) {
    if (save[key] === undefined || save[key] === null) return false;
  }
  if (typeof save['tick'] !== 'number' || !Number.isFinite(save['tick'])) return false;
  const rng = save['rng'] as Record<string, unknown> | undefined;
  if (!rng || typeof rng['a'] !== 'number' || typeof rng['d'] !== 'number') return false;
  const systems = save['systems'] as Record<string, unknown> | undefined;
  if (!systems) return false;
  for (const id of SYSTEM_IDS) if (!systems[id]) return false;
  const districts = save['districts'] as Record<string, unknown> | undefined;
  if (!districts) return false;
  for (const id of DISTRICT_IDS) if (!districts[id]) return false;
  return true;
}

/**
 * Fill in any field added since the save was written but not worth a numbered
 * migration. Keeps old saves loadable without a migration for every tweak.
 */
function backfillDefaults(save: UnknownSave): void {
  const arrays: [string, unknown[]][] = [
    ['incidents', []],
    ['riskMods', []],
    ['vulnerabilityMods', []],
    ['workOrders', []],
    ['dispatch', []],
    ['citizens', []],
    ['history', []],
    ['log', []],
  ];
  for (const [key, fallback] of arrays) {
    if (!Array.isArray(save[key])) save[key] = fallback;
  }
  const objects = ['cooldowns', 'policies', 'flags', 'metrics'];
  for (const key of objects) {
    if (!save[key] || typeof save[key] !== 'object') save[key] = {};
  }
  if (typeof save['nextId'] !== 'number') save['nextId'] = 1;
  if (typeof save['speed'] !== 'number') save['speed'] = 1;
  if (!save['stats'] || typeof save['stats'] !== 'object') {
    save['stats'] = {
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
  if (!save['budget'] || typeof save['budget'] !== 'object') {
    const allocation: Record<string, number> = {};
    for (const id of SYSTEM_IDS) allocation[id] = 1;
    save['budget'] = {
      allocation,
      maintenanceSpend: 6,
      ledger: [],
      committed: 0,
      taxModifier: 1,
      serviceFeeModifier: 1,
    };
  }
  // Systems gained fields over time; default the optional ones.
  const systems = save['systems'] as Record<string, Record<string, unknown>>;
  for (const id of SYSTEM_IDS) {
    const s = systems[id];
    if (!s) continue;
    if (typeof s['dependencyDisruption'] !== 'number') s['dependencyDisruption'] = 0;
    if (typeof s['upgradeBonus'] !== 'number') s['upgradeBonus'] = 0;
    if (typeof s['redundancy'] !== 'number') s['redundancy'] = 0.12;
    if (!Array.isArray(s['trend'])) s['trend'] = [];
  }
}

/**
 * Migrate a save to the current schema.
 * Returns null when the save cannot be brought forward.
 */
export function migrateSave(save: UnknownSave, declaredVersion: number): SimState | null {
  let version = typeof save['schemaVersion'] === 'number' ? save['schemaVersion'] : declaredVersion;
  if (!Number.isFinite(version) || version <= 0) return null;
  // A save from the future cannot be understood.
  if (version > SCHEMA_VERSION) return null;

  let working = save;
  let guard = 0;
  while (version < SCHEMA_VERSION) {
    const step = MIGRATIONS[version];
    if (!step) return null;
    working = step(working);
    const next = typeof working['schemaVersion'] === 'number' ? working['schemaVersion'] : version + 1;
    if (next <= version) return null; // A migration that does not advance would loop.
    version = next;
    if (++guard > 32) return null;
  }

  working['schemaVersion'] = SCHEMA_VERSION;
  backfillDefaults(working);
  if (!looksLikeSimState(working)) return null;
  return working as unknown as SimState;
}
