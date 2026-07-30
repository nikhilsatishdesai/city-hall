/**
 * Application shell.
 *
 * Owns the layout, the keyboard shortcuts, the WebGL fallback and the error
 * boundary. Everything that touches simulation state does so through the store.
 */
import { Component, useEffect, useMemo, useRef, type ErrorInfo, type ReactElement, type ReactNode } from 'react';
import { CityScene } from '@/city/CityScene';
import { useGameStore } from '@/state/store';
import { useSimulationRunner } from '@/state/runner';
import { audio } from '@/audio/audio';
import { TopBar } from '@/ui/TopBar';
import { StatusStrip } from '@/ui/StatusStrip';
import { IncidentQueue } from '@/ui/IncidentQueue';
import { ContextDock } from '@/ui/ContextDock';
import { UtilityRail } from '@/ui/UtilityRail';
import { MainMenu } from '@/ui/MainMenu';
import { Onboarding } from '@/ui/Onboarding';
import { Toasts } from '@/ui/Toasts';
import { DepartmentsPanel } from '@/ui/panels/Departments';
import { PoliciesPanel } from '@/ui/panels/Policies';
import { HistoryPanel, LogPanel } from '@/ui/panels/Log';
import { ReportPanel } from '@/ui/panels/Report';
import { SavesPanel } from '@/ui/panels/Saves';
import { HelpPanel, SettingsPanel } from '@/ui/panels/Settings';
import '@/ui/styles.css';

/* ------------------------------------------------------------------ *
 * WebGL detection
 * ------------------------------------------------------------------ */

function webglAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2') ??
      canvas.getContext('webgl') ??
      canvas.getContext('experimental-webgl');
    return gl !== null;
  } catch {
    return false;
  }
}

function Fallback({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <div className="fallback">
      <div className="fallback__inner">
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Error boundary
 * ------------------------------------------------------------------ */

interface BoundaryState {
  error: Error | null;
}

class ErrorBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Surfaced rather than swallowed, so a rendering failure is diagnosable.
    console.error('CITY HALL render error', error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <Fallback title="Something went wrong">
          <p>
            The interface hit an unexpected error. Your autosave is intact — reload the page and load
            it from the saves panel.
          </p>
          <pre>{this.state.error.message}</pre>
          <p>
            <button className="btn btn--primary" onClick={() => window.location.reload()}>
              Reload
            </button>
          </p>
        </Fallback>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------------------------------------------ *
 * Keyboard shortcuts
 * ------------------------------------------------------------------ */

function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      // Never hijack typing.
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      const store = useGameStore.getState();
      if (store.screen !== 'playing') return;

      switch (event.key) {
        case ' ':
          event.preventDefault();
          store.togglePause();
          break;
        case '1':
          store.setSpeed(1);
          break;
        case '2':
          store.setSpeed(2);
          break;
        case '3':
          store.setSpeed(4);
          break;
        case 'Escape':
          if (store.openPanel) store.togglePanel(store.openPanel);
          else if (store.selection.kind !== 'none') store.select({ kind: 'none' });
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}

/* ------------------------------------------------------------------ *
 * Preference application and audio
 * ------------------------------------------------------------------ */

function usePreferenceEffects(): void {
  const prefs = useGameStore((s) => s.prefs);
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--text-scale', String(prefs.textScale));
    root.dataset['contrast'] = prefs.highContrast ? 'high' : 'normal';
    root.dataset['motion'] = prefs.reducedMotion ? 'reduced' : 'normal';
  }, [prefs.textScale, prefs.highContrast, prefs.reducedMotion]);

  useEffect(() => {
    audio.setLevels({
      master: prefs.master,
      ambience: prefs.ambience,
      effects: prefs.effects,
      muted: prefs.muted,
    });
  }, [prefs.master, prefs.ambience, prefs.effects, prefs.muted]);

  // Web Audio needs a gesture before it will start.
  useEffect(() => {
    const onFirstGesture = (): void => {
      audio.start();
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
    window.addEventListener('pointerdown', onFirstGesture);
    window.addEventListener('keydown', onFirstGesture);
    return () => {
      window.removeEventListener('pointerdown', onFirstGesture);
      window.removeEventListener('keydown', onFirstGesture);
    };
  }, []);
}

/** Keeps the ambience in step with the weather and how busy the city is. */
function useAudioAmbience(): void {
  const lastDispatch = useRef(0);
  const lastIncident = useRef(0);
  useEffect(() => {
    const interval = window.setInterval(() => {
      const sim = useGameStore.getState().sim;
      if (!sim) return;
      const activity = Math.min(
        1,
        sim.incidents.filter((i) => i.resolvedTick === undefined).length / 4 + 0.35,
      );
      const hourOfDay = ((sim.tick % 1440) + 1440) % 1440;
      const night = hourOfDay < 330 || hourOfDay > 1140 ? 1 : 0;
      audio.update(sim.weather.current, activity, night);

      // A siren when a new unit is dispatched, an alert on a new incident.
      if (sim.dispatch.length > lastDispatch.current) audio.siren();
      lastDispatch.current = sim.dispatch.length;
      if (sim.stats.incidentsDetected > lastIncident.current) {
        const worst = sim.incidents.some(
          (i) => i.resolvedTick === undefined && (i.severity === 'critical' || i.severity === 'citywide'),
        );
        audio.alert(worst);
      }
      lastIncident.current = sim.stats.incidentsDetected;
    }, 1200);
    return () => window.clearInterval(interval);
  }, []);
}

/* ------------------------------------------------------------------ *
 * Panels
 * ------------------------------------------------------------------ */

function ActivePanel(): ReactElement | null {
  const openPanel = useGameStore((s) => s.openPanel);
  switch (openPanel) {
    case 'departments':
      return <DepartmentsPanel />;
    case 'policies':
      return <PoliciesPanel />;
    case 'log':
      return <LogPanel />;
    case 'history':
      return <HistoryPanel />;
    case 'report':
      return <ReportPanel />;
    case 'saves':
      return <SavesPanel />;
    case 'settings':
      return <SettingsPanel />;
    case 'help':
      return <HelpPanel />;
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ *
 * App
 * ------------------------------------------------------------------ */

function Game(): ReactElement {
  useSimulationRunner();
  useShortcuts();
  useAudioAmbience();

  const screen = useGameStore((s) => s.screen);
  const ended = useGameStore((s) => s.sim?.end !== undefined && s.sim?.end !== null);
  const endAcknowledged = useGameStore((s) => s.endAcknowledged);

  return (
    <div className="app">
      <div className="city-canvas">
        <CityScene />
      </div>

      {screen === 'playing' && (
        <>
          <div className="hud">
            <TopBar />
            <UtilityRail />
            <div className="hud-centre">
              <StatusStrip />
            </div>
            <IncidentQueue />
            <ContextDock />
          </div>
          <Onboarding />
          <ActivePanel />
          {ended && !endAcknowledged && <ReportPanel asModal />}
        </>
      )}

      {screen === 'menu' && <MainMenu />}
      <Toasts />
    </div>
  );
}

export function App(): ReactElement {
  const fatalError = useGameStore((s) => s.fatalError);
  usePreferenceEffects();
  const hasWebgl = useMemo(webglAvailable, []);

  if (fatalError) {
    return (
      <Fallback title="The city data could not be loaded">
        <p>
          CITY HALL validates its content at startup and refuses to run on invalid data rather than
          producing a silently broken city. The validator reported:
        </p>
        <pre>{fatalError}</pre>
      </Fallback>
    );
  }

  if (!hasWebgl) {
    return (
      <Fallback title="This browser cannot render the city">
        <p>
          CITY HALL needs WebGL to draw its 3D diorama, and this browser either does not support it or
          has it disabled. Try a current version of Chrome, Edge, Firefox or Safari, and check that
          hardware acceleration is enabled.
        </p>
        <p>
          Nothing is wrong with your saved cities — they will load normally once WebGL is available.
        </p>
      </Fallback>
    );
  }

  return (
    <ErrorBoundary>
      <Game />
    </ErrorBoundary>
  );
}
