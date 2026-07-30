/**
 * Save/load.
 *
 * Saves are plain JSON in localStorage: one autosave slot, three manual slots,
 * plus export/import to a file. Because `SimState` is fully serialisable and the
 * PRNG state travels with it, a reloaded save continues bit-for-bit identically.
 */
import type { SimState } from '@/simulation/types';
import { SCHEMA_VERSION } from '@/simulation/state';
import { migrateSave, type UnknownSave } from './migrations';

const PREFIX = 'city-hall';
export const AUTOSAVE_SLOT = 'auto';
export const MANUAL_SLOTS = ['1', '2', '3'] as const;
export type SlotId = typeof AUTOSAVE_SLOT | (typeof MANUAL_SLOTS)[number];

export interface SaveMeta {
  slot: SlotId;
  savedAt: number;
  tick: number;
  mode: string;
  difficulty: string;
  seed: number;
  /** Short human summary shown in the load list. */
  headline: string;
  schemaVersion: number;
}

export interface SaveFile {
  kind: 'city-hall-save';
  schemaVersion: number;
  savedAt: number;
  meta: SaveMeta;
  sim: SimState;
}

export class SaveError extends Error {
  constructor(
    message: string,
    public readonly recoverable: boolean,
  ) {
    super(message);
    this.name = 'SaveError';
  }
}

function slotKey(slot: SlotId): string {
  return `${PREFIX}:save:${slot}`;
}

function metaKey(slot: SlotId): string {
  return `${PREFIX}:meta:${slot}`;
}

function storage(): Storage | null {
  try {
    // Access can throw in private-browsing modes.
    const s = window.localStorage;
    const probe = `${PREFIX}:probe`;
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

export function storageAvailable(): boolean {
  return storage() !== null;
}

function headlineFor(sim: SimState): string {
  const days = Math.floor(sim.tick / 1440);
  if (sim.end) return `${sim.end.reason.replace(/_/g, ' ')} — day ${days}`;
  return `Day ${days} · treasury ${Math.round(sim.world.treasury)} MC · trust ${Math.round(
    sim.world.publicTrust,
  )}`;
}

export function buildSaveFile(sim: SimState, slot: SlotId): SaveFile {
  const savedAt = Date.now();
  const meta: SaveMeta = {
    slot,
    savedAt,
    tick: sim.tick,
    mode: sim.mode,
    difficulty: sim.difficulty,
    seed: sim.seed,
    headline: headlineFor(sim),
    schemaVersion: SCHEMA_VERSION,
  };
  return {
    kind: 'city-hall-save',
    schemaVersion: SCHEMA_VERSION,
    savedAt,
    meta,
    // Structured clone so later mutation of the live state cannot corrupt the save.
    sim: structuredClone(sim),
  };
}

export function saveToSlot(sim: SimState, slot: SlotId): SaveMeta {
  const store = storage();
  if (!store) throw new SaveError('Browser storage is unavailable, so saving is disabled.', true);
  const file = buildSaveFile(sim, slot);
  try {
    store.setItem(slotKey(slot), JSON.stringify(file));
    store.setItem(metaKey(slot), JSON.stringify(file.meta));
  } catch (err) {
    // Most commonly a quota error.
    throw new SaveError(
      `Could not write the save (${err instanceof Error ? err.message : 'unknown error'}).`,
      true,
    );
  }
  return file.meta;
}

/**
 * Read a slot. Returns null for an empty slot and throws a `SaveError` for a
 * corrupted one, so the UI can offer to clear it rather than crashing.
 */
export function loadFromSlot(slot: SlotId): SimState | null {
  const store = storage();
  if (!store) return null;
  const raw = store.getItem(slotKey(slot));
  if (!raw) return null;
  return parseSave(raw, `slot ${slot}`);
}

export function parseSave(raw: string, source: string): SimState {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SaveError(`The save in ${source} is not valid JSON and cannot be read.`, true);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new SaveError(`The save in ${source} is empty or malformed.`, true);
  }
  const file = parsed as Partial<SaveFile>;
  if (file.kind !== 'city-hall-save') {
    throw new SaveError(`${source} does not contain a CITY HALL save.`, true);
  }
  if (!file.sim || typeof file.sim !== 'object') {
    throw new SaveError(`The save in ${source} has no simulation data.`, true);
  }
  const migrated = migrateSave(file.sim as unknown as UnknownSave, file.schemaVersion ?? 0);
  if (!migrated) {
    throw new SaveError(
      `The save in ${source} was made by an incompatible version (schema ${
        file.schemaVersion ?? 'unknown'
      }) and cannot be migrated.`,
      true,
    );
  }
  return migrated;
}

export function readMeta(slot: SlotId): SaveMeta | null {
  const store = storage();
  if (!store) return null;
  const raw = store.getItem(metaKey(slot));
  if (!raw) return null;
  try {
    const meta = JSON.parse(raw) as SaveMeta;
    return typeof meta?.tick === 'number' ? meta : null;
  } catch {
    return null;
  }
}

export function allSlotMeta(): Record<SlotId, SaveMeta | null> {
  return {
    auto: readMeta('auto'),
    '1': readMeta('1'),
    '2': readMeta('2'),
    '3': readMeta('3'),
  };
}

export function clearSlot(slot: SlotId): void {
  const store = storage();
  if (!store) return;
  store.removeItem(slotKey(slot));
  store.removeItem(metaKey(slot));
}

export function clearAllSaves(): void {
  for (const slot of ['auto', ...MANUAL_SLOTS] as SlotId[]) clearSlot(slot);
}

/* ------------------------------------------------------------------ *
 * Export / import
 * ------------------------------------------------------------------ */

export function exportSaveText(sim: SimState): string {
  return JSON.stringify(buildSaveFile(sim, 'auto'), null, 2);
}

export function downloadSave(sim: SimState): void {
  const text = exportSaveText(sim);
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const days = Math.floor(sim.tick / 1440);
  link.href = url;
  link.download = `city-hall-day${days}-seed${sim.seed}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Revoke on the next frame so Safari has time to start the download.
  requestAnimationFrame(() => URL.revokeObjectURL(url));
}

export function importSaveText(text: string): SimState {
  return parseSave(text, 'the imported file');
}

/* ------------------------------------------------------------------ *
 * UI preferences (kept separate from saves)
 * ------------------------------------------------------------------ */

export interface Preferences {
  quality: 'auto' | 'high' | 'medium' | 'low';
  reducedMotion: boolean;
  highContrast: boolean;
  colourBlindPatterns: boolean;
  textScale: number;
  master: number;
  ambience: number;
  effects: number;
  muted: boolean;
  /** Whether the onboarding tour has been completed. */
  onboarded: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  quality: 'auto',
  reducedMotion: false,
  highContrast: false,
  colourBlindPatterns: false,
  textScale: 1,
  master: 0.7,
  ambience: 0.5,
  effects: 0.7,
  muted: true,
  onboarded: false,
};

const PREF_KEY = `${PREFIX}:prefs`;

export function loadPreferences(): Preferences {
  const store = storage();
  if (!store) return { ...DEFAULT_PREFERENCES };
  const raw = store.getItem(PREF_KEY);
  if (!raw) return { ...DEFAULT_PREFERENCES };
  try {
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return { ...DEFAULT_PREFERENCES, ...parsed };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

export function savePreferences(prefs: Preferences): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Preferences are not important enough to surface an error for.
  }
}
