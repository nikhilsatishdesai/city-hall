/**
 * The simulation runner.
 *
 * Converts real elapsed time into whole simulation minutes and feeds them to the
 * engine. Because only whole minutes are ever advanced and the accumulator
 * carries the remainder, the result is identical regardless of frame rate — a
 * 30 FPS machine and a 144 FPS machine reach the same state at the same tick.
 */
import { useEffect, useRef } from 'react';
import { MAX_TICKS_PER_FRAME, TICKS_PER_REAL_SECOND } from '@/simulation/clock';
import { advanceSim, useGameStore } from './store';

/** How often the UI is told to re-read the simulation, in real milliseconds. */
const UI_COMMIT_INTERVAL_MS = 120;
/** Autosave cadence, in real milliseconds. */
const AUTOSAVE_INTERVAL_MS = 60_000;

export function useSimulationRunner(): void {
  const accumulator = useRef(0);
  const lastFrame = useRef<number | null>(null);
  const lastCommit = useRef(0);
  const lastAutosave = useRef(0);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    const step = (now: number): void => {
      raf.current = requestAnimationFrame(step);
      const store = useGameStore.getState();
      const sim = store.sim;

      if (lastFrame.current === null) {
        lastFrame.current = now;
        return;
      }
      // Clamp the delta so returning to a backgrounded tab does not fast-forward
      // hours in one frame.
      const deltaSeconds = Math.min(0.5, (now - lastFrame.current) / 1000);
      lastFrame.current = now;

      if (!sim || store.screen !== 'playing' || sim.end) {
        accumulator.current = 0;
        return;
      }

      const rate = TICKS_PER_REAL_SECOND[sim.speed];
      if (rate > 0) {
        accumulator.current += deltaSeconds * rate;
        const whole = Math.floor(accumulator.current);
        if (whole > 0) {
          accumulator.current -= whole;
          advanceSim(Math.min(whole, MAX_TICKS_PER_FRAME));
        }
      } else {
        // Paused: drop any partial minute so unpausing does not jump.
        accumulator.current = 0;
      }

      // Tell React to re-read at a fixed cadence rather than every frame.
      if (now - lastCommit.current >= UI_COMMIT_INTERVAL_MS) {
        lastCommit.current = now;
        store.commit();
      }

      if (now - lastAutosave.current >= AUTOSAVE_INTERVAL_MS) {
        lastAutosave.current = now;
        // Skip the very first tick so a fresh city is not autosaved instantly.
        if (sim.tick > 0) store.save('auto');
      }
    };

    raf.current = requestAnimationFrame(step);
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
      lastFrame.current = null;
    };
  }, []);

  // Pause when the tab is hidden so the city does not run unobserved.
  useEffect(() => {
    const onVisibility = (): void => {
      if (document.hidden) {
        const store = useGameStore.getState();
        if (store.sim && store.sim.speed !== 0) {
          store.sim.speed = 0;
          store.commit();
        }
      }
      lastFrame.current = null;
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
}

/**
 * Advance the simulation by a fixed number of minutes, ignoring speed.
 * Used by the end-to-end tests to reach a deterministic state quickly.
 */
export function debugAdvance(minutes: number): void {
  advanceSim(minutes);
  useGameStore.getState().commit();
}
