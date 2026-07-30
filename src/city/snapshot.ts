/**
 * The render bridge.
 *
 * The 3D scene reads a throttled `VisualSnapshot` from a ref instead of
 * subscribing to the store. That keeps React out of the frame loop entirely:
 * meshes read plain data, and rebuilding the snapshot happens a few times a
 * second rather than sixty.
 */
import { createContext, useContext, useRef, type MutableRefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import { buildVisualSnapshot, type VisualSnapshot } from '@/simulation/selectors';
import { getContentRef, getSim, useGameStore } from '@/state/store';

/** How often the snapshot is rebuilt, in real seconds. */
const REBUILD_INTERVAL = 0.2;

export type SnapshotRef = MutableRefObject<VisualSnapshot | null>;

export const SnapshotContext = createContext<SnapshotRef>({ current: null });

export function useSnapshotRef(): SnapshotRef {
  return useContext(SnapshotContext);
}

/** Creates the ref and keeps it fresh. Mounted once inside the Canvas. */
export function useSnapshotSource(): SnapshotRef {
  const ref = useRef<VisualSnapshot | null>(null);
  const elapsed = useRef(REBUILD_INTERVAL);
  const lastOverlay = useRef<string | null>(null);
  const lastTick = useRef(-1);

  useFrame((_, delta) => {
    elapsed.current += delta;
    const overlay = useGameStore.getState().overlay;
    const sim = getSim();
    if (!sim) {
      ref.current = null;
      return;
    }
    // Rebuild on the interval, or immediately if the overlay changed or the
    // simulation is paused and something else moved the tick.
    const overlayChanged = overlay !== lastOverlay.current;
    if (elapsed.current < REBUILD_INTERVAL && !overlayChanged && sim.tick === lastTick.current) {
      return;
    }
    elapsed.current = 0;
    lastOverlay.current = overlay;
    lastTick.current = sim.tick;
    ref.current = buildVisualSnapshot(sim, getContentRef(), overlay);
  });

  return ref;
}

/** Read the current snapshot, or null before the first build. */
export function readSnapshot(ref: SnapshotRef): VisualSnapshot | null {
  return ref.current;
}
