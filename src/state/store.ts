/**
 * Application store.
 *
 * The authoritative `SimState` lives here but is mutated in place by the runner
 * rather than cloned every frame — a deep clone at 4x speed would dominate the
 * frame budget. React is notified through a `version` counter, and the 3D scene
 * bypasses React entirely by reading the live state inside its own frame loop.
 */
import { create } from 'zustand';
import { getContent, type GameContent } from '@/data/loaders';
import {
  advance,
  applyCommand,
  cloneState,
  log,
  seedCrisisStart,
} from '@/simulation/engine';
import { createSimState, type NewGameOptions } from '@/simulation/state';
import type {
  Command,
  CommandResult,
  DistrictId,
  OverlayId,
  SimSpeed,
  SimState,
  SystemId,
} from '@/simulation/types';
import {
  AUTOSAVE_SLOT,
  allSlotMeta,
  clearAllSaves,
  clearSlot,
  downloadSave,
  importSaveText,
  loadFromSlot,
  loadPreferences,
  savePreferences,
  saveToSlot,
  SaveError,
  type Preferences,
  type SaveMeta,
  type SlotId,
} from './persistence';

/* ------------------------------------------------------------------ *
 * Selection and panels
 * ------------------------------------------------------------------ */

export type Selection =
  | { kind: 'none' }
  | { kind: 'building'; id: string }
  | { kind: 'district'; id: DistrictId }
  | { kind: 'road'; id: string }
  | { kind: 'incident'; id: string };

export type PanelId =
  | 'departments'
  | 'policies'
  | 'log'
  | 'report'
  | 'saves'
  | 'settings'
  | 'history'
  | 'help';

export interface Toast {
  id: number;
  text: string;
  tone: 'info' | 'good' | 'bad' | 'warn';
}

export type Screen = 'menu' | 'playing';

export interface GameStore {
  content: GameContent;
  sim: SimState | null;
  /** Bumped whenever `sim` mutates, so React selectors re-run. */
  version: number;
  screen: Screen;
  /** Non-null when the engine could not be started. */
  fatalError: string | null;

  selection: Selection;
  overlay: OverlayId | null;
  openPanel: PanelId | null;
  incidentQueueOpen: boolean;
  /** Incident the dock is focused on, if any. */
  focusedIncidentId: string | null;
  /** Set when the camera should fly to a target. */
  cameraTarget: { kind: 'building' | 'district' | 'reset'; id?: string } | null;
  toasts: Toast[];
  prefs: Preferences;
  slots: Record<SlotId, SaveMeta | null>;
  /** Last save/load problem, surfaced in the saves panel. */
  saveError: string | null;
  /** True while the tenure report is being shown after an ending. */
  endAcknowledged: boolean;

  /* actions */
  newGame: (options: NewGameOptions) => void;
  dispatchCommand: (cmd: Command) => CommandResult;
  setSpeed: (speed: SimSpeed) => void;
  togglePause: () => void;
  select: (selection: Selection) => void
  ;
  setOverlay: (overlay: OverlayId | null) => void;
  togglePanel: (panel: PanelId) => void;
  setIncidentQueueOpen: (open: boolean) => void;
  focusIncident: (id: string | null) => void;
  requestCamera: (target: GameStore['cameraTarget']) => void;
  pushToast: (text: string, tone?: Toast['tone']) => void;
  dismissToast: (id: number) => void;
  setPrefs: (patch: Partial<Preferences>) => void;
  save: (slot: SlotId) => void;
  load: (slot: SlotId) => void;
  deleteSlot: (slot: SlotId) => void;
  exportSave: () => void;
  importSave: (text: string) => void;
  resetCity: () => void;
  returnToMenu: () => void;
  acknowledgeEnd: () => void;
  /** Called by the runner after it has advanced the simulation. */
  commit: () => void;
  setAllocation: (systemId: SystemId, value: number) => void;
  setPatrolShare: (districtId: DistrictId, value: number) => void;
}

let toastId = 1;

/** Content is compiled once at module load; a failure here is fatal and shown. */
let initialContent: GameContent | null = null;
let initialError: string | null = null;
try {
  initialContent = getContent();
} catch (err) {
  initialError = err instanceof Error ? err.message : 'Unknown content error';
}

export const useGameStore = create<GameStore>((set, get) => ({
  content: initialContent as GameContent,
  sim: null,
  version: 0,
  screen: 'menu',
  fatalError: initialError,

  selection: { kind: 'none' },
  overlay: null,
  openPanel: null,
  incidentQueueOpen: true,
  focusedIncidentId: null,
  cameraTarget: null,
  toasts: [],
  prefs: loadPreferences(),
  slots: allSlotMeta(),
  saveError: null,
  endAcknowledged: false,

  newGame: (options) => {
    const content = get().content;
    const sim = createSimState(content, options);
    if (options.mode === 'crisis') seedCrisisStart(sim, content);
    else log(sim, 'milestone', 'You have taken office. The city is yours to run.');
    set({
      sim,
      version: get().version + 1,
      screen: 'playing',
      selection: { kind: 'none' },
      overlay: null,
      openPanel: null,
      focusedIncidentId: null,
      endAcknowledged: false,
      cameraTarget: { kind: 'reset' },
      saveError: null,
    });
  },

  dispatchCommand: (cmd) => {
    const { sim, content } = get();
    if (!sim) return { ok: false, reason: 'No city is running.' };
    const result = applyCommand(sim, content, cmd);
    if (!result.ok && result.reason) {
      get().pushToast(result.reason, 'bad');
    } else if (result.message) {
      get().pushToast(result.message, 'good');
    }
    get().commit();
    return result;
  },

  setSpeed: (speed) => {
    const { sim } = get();
    if (!sim) return;
    sim.speed = speed;
    get().commit();
  },

  togglePause: () => {
    const { sim } = get();
    if (!sim) return;
    sim.speed = sim.speed === 0 ? 1 : 0;
    get().commit();
  },

  select: (selection) => {
    set({ selection });
    if (selection.kind === 'incident') set({ focusedIncidentId: selection.id });
  },

  setOverlay: (overlay) => set({ overlay }),

  togglePanel: (panel) => set({ openPanel: get().openPanel === panel ? null : panel }),

  setIncidentQueueOpen: (open) => set({ incidentQueueOpen: open }),

  focusIncident: (id) => {
    set({ focusedIncidentId: id });
    if (id) {
      const sim = get().sim;
      const inc = sim?.incidents.find((i) => i.id === id);
      if (inc) {
        set({ selection: { kind: 'incident', id } });
        if (inc.target.buildingId) {
          set({ cameraTarget: { kind: 'building', id: inc.target.buildingId } });
        } else {
          set({ cameraTarget: { kind: 'district', id: inc.target.districtId } });
        }
      }
    }
  },

  requestCamera: (target) => set({ cameraTarget: target }),

  pushToast: (text, tone = 'info') => {
    const toast: Toast = { id: toastId++, text, tone };
    set({ toasts: [...get().toasts.slice(-4), toast] });
    // Toasts are transient; drop them after a few seconds.
    window.setTimeout(() => get().dismissToast(toast.id), 5200);
  },

  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

  setPrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    savePreferences(prefs);
    set({ prefs });
  },

  save: (slot) => {
    const { sim } = get();
    if (!sim) return;
    try {
      saveToSlot(sim, slot);
      set({ slots: allSlotMeta(), saveError: null });
      if (slot !== AUTOSAVE_SLOT) get().pushToast(`Saved to slot ${slot}.`, 'good');
    } catch (err) {
      const message = err instanceof SaveError ? err.message : 'Could not save.';
      set({ saveError: message });
      get().pushToast(message, 'bad');
    }
  },

  load: (slot) => {
    try {
      const sim = loadFromSlot(slot);
      if (!sim) {
        set({ saveError: 'That slot is empty.' });
        return;
      }
      // Loaded saves resume paused so the player can orient themselves.
      sim.speed = 0;
      set({
        sim,
        version: get().version + 1,
        screen: 'playing',
        selection: { kind: 'none' },
        focusedIncidentId: null,
        openPanel: null,
        saveError: null,
        endAcknowledged: false,
        cameraTarget: { kind: 'reset' },
      });
      get().pushToast('City restored. Simulation is paused.', 'good');
    } catch (err) {
      const message = err instanceof SaveError ? err.message : 'Could not read that save.';
      set({ saveError: message });
      get().pushToast(message, 'bad');
    }
  },

  deleteSlot: (slot) => {
    clearSlot(slot);
    set({ slots: allSlotMeta(), saveError: null });
  },

  exportSave: () => {
    const { sim } = get();
    if (!sim) return;
    downloadSave(sim);
    get().pushToast('Save exported.', 'good');
  },

  importSave: (text) => {
    try {
      const sim = importSaveText(text);
      sim.speed = 0;
      set({
        sim,
        version: get().version + 1,
        screen: 'playing',
        selection: { kind: 'none' },
        openPanel: null,
        saveError: null,
        endAcknowledged: false,
        cameraTarget: { kind: 'reset' },
      });
      get().pushToast('Save imported. Simulation is paused.', 'good');
    } catch (err) {
      const message = err instanceof SaveError ? err.message : 'That file is not a valid save.';
      set({ saveError: message });
      get().pushToast(message, 'bad');
    }
  },

  resetCity: () => {
    clearAllSaves();
    set({
      sim: null,
      screen: 'menu',
      slots: allSlotMeta(),
      selection: { kind: 'none' },
      openPanel: null,
      overlay: null,
      saveError: null,
      version: get().version + 1,
    });
  },

  returnToMenu: () => {
    const { sim } = get();
    if (sim) sim.speed = 0;
    set({ screen: 'menu', openPanel: null, version: get().version + 1 });
  },

  acknowledgeEnd: () => set({ endAcknowledged: true }),

  commit: () => set({ version: get().version + 1 }),

  setAllocation: (systemId, value) => {
    get().dispatchCommand({ t: 'setAllocation', systemId, value });
  },

  setPatrolShare: (districtId, value) => {
    get().dispatchCommand({ t: 'setPatrolShare', districtId, value });
  },
}));

/* ------------------------------------------------------------------ *
 * Direct access for the render loop
 * ------------------------------------------------------------------ */

/** The live simulation state. Read-only for renderers. */
export function getSim(): SimState | null {
  return useGameStore.getState().sim;
}

export function getContentRef(): GameContent {
  return useGameStore.getState().content;
}

/**
 * Subscribe to a derived value of the simulation.
 * Re-runs on every commit, but only re-renders when the value actually changes.
 */
export function useSim<T>(selector: (sim: SimState) => T, fallback: T): T {
  return useGameStore((state) => (state.sim ? selector(state.sim) : fallback));
}

/** Advance the simulation. Called only by the runner. */
export function advanceSim(minutes: number): void {
  const { sim, content } = useGameStore.getState();
  if (!sim || sim.end) return;
  advance(sim, content, minutes);
}

/** Snapshot for saving without exposing the mutable object. */
export function snapshotSim(): SimState | null {
  const sim = getSim();
  return sim ? cloneState(sim) : null;
}
