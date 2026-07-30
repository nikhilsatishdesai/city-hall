/**
 * A small, explicit control surface on `window` for the end-to-end tests.
 *
 * Exposed in every build rather than only in development, because the Playwright
 * suite runs against the production bundle — testing the artefact that actually
 * ships is worth more than hiding a read-mostly debug hook. It contains no
 * capability the player does not already have through the interface, and the
 * simulation stays the single source of truth either way.
 */
import type { Command, CommandResult, DistrictId, OverlayId, Severity, SimState } from '@/simulation/types';
import { materialise } from '@/simulation/incidents';
import { buildVisualSnapshot, type VisualSnapshot } from '@/simulation/selectors';
import { exportSaveText, type SlotId } from './persistence';
import { useGameStore, type Selection } from './store';
import { debugAdvance } from './runner';

export interface CityHallTestApi {
  /** Advance the simulation by whole in-game minutes, ignoring speed. */
  advance: (minutes: number) => void;
  /** The live simulation state. Mutating it is allowed but only tests should. */
  getSim: () => SimState;
  /** A compact snapshot for assertions. */
  debugState: () => {
    tick: number;
    incidents: number;
    treasury: number;
    trust: number;
    speed: number;
    liberties: number;
  };
  /**
   * A stable hash of the whole simulation state, used to prove that a reloaded
   * save continues identically.
   */
  fingerprint: () => string;
  dispatch: (command: Command) => CommandResult;
  select: (selection: Selection) => void;
  requestCamera: (target: { kind: 'building' | 'district' | 'reset'; id?: string }) => void;
  getOverlay: () => OverlayId | null;
  setOverlay: (overlay: OverlayId | null) => void;
  getQuality: () => string;
  /**
   * The exact plain-data description the 3D scene consumes. Asserting on this is
   * how the visual tests prove a cue is genuinely present, rather than trusting a
   * screenshot to look right.
   */
  renderSnapshot: () => VisualSnapshot;
  save: (slot: SlotId) => void;
  load: (slot: SlotId) => void;
  exportText: () => string;
  /** Force a specific incident into existence, for branch tests. */
  spawnForTest: (templateId: string, districtId: DistrictId, severity?: Severity) => string;
}

function cheapHash(value: string): string {
  // FNV-1a. Enough to detect any divergence between two runs.
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

export function installTestBridge(): void {
  const api: CityHallTestApi = {
    advance: (minutes) => debugAdvance(minutes),

    getSim: () => {
      const sim = useGameStore.getState().sim;
      if (!sim) throw new Error('No city is running');
      return sim;
    },

    debugState: () => {
      const sim = api.getSim();
      return {
        tick: sim.tick,
        incidents: sim.incidents.filter((i) => i.resolvedTick === undefined).length,
        treasury: sim.world.treasury,
        trust: sim.world.publicTrust,
        speed: sim.speed,
        liberties: sim.world.civilLiberties,
      };
    },

    fingerprint: () => {
      const sim = api.getSim();
      // `speed` is a presentation setting, not simulation state, so it is excluded.
      const { speed: _speed, ...rest } = sim;
      return cheapHash(JSON.stringify(rest));
    },

    dispatch: (command) => useGameStore.getState().dispatchCommand(command),

    select: (selection) => useGameStore.getState().select(selection),

    requestCamera: (target) => useGameStore.getState().requestCamera(target),

    getOverlay: () => useGameStore.getState().overlay,

    setOverlay: (overlay) => useGameStore.getState().setOverlay(overlay),

    renderSnapshot: () => {
      const { content, overlay } = useGameStore.getState();
      return buildVisualSnapshot(api.getSim(), content, overlay);
    },

    getQuality: () => useGameStore.getState().prefs.quality,

    save: (slot) => useGameStore.getState().save(slot),

    load: (slot) => useGameStore.getState().load(slot),

    exportText: () => exportSaveText(api.getSim()),

    spawnForTest: (templateId, districtId, severity) => {
      const { content } = useGameStore.getState();
      const sim = api.getSim();
      const template = content.templateById[templateId];
      if (!template) throw new Error(`Unknown template ${templateId}`);
      const kind = template.content.targetKind;
      let target;
      if (kind === 'building') {
        const types = template.content.targetBuildingTypes;
        const building =
          content.buildings.find(
            (b) => b.district === districtId && (!types || types.includes(b.type)),
          ) ?? content.buildings.find((b) => !types || types.includes(b.type));
        if (!building) throw new Error(`No building matches ${templateId}`);
        target = {
          kind: 'building' as const,
          districtId: building.district,
          buildingId: building.id,
          label: building.name,
        };
      } else if (kind === 'road') {
        target = {
          kind: 'road' as const,
          districtId,
          roadEdgeId: 'e_h_2_2',
          label: 'test route',
        };
      } else if (kind === 'network') {
        target = { kind: 'network' as const, districtId, label: 'network' };
      } else {
        target = {
          kind: 'district' as const,
          districtId,
          label: content.districtById[districtId]?.name ?? districtId,
        };
      }
      const incident = materialise(sim, content, template, target, 1, severity);
      useGameStore.getState().commit();
      return incident.id;
    },
  };

  (window as unknown as { __cityHall: CityHallTestApi }).__cityHall = api;
}
