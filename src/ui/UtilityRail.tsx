/**
 * Left utility rail: overlays, departments, policy, log, report, saves, settings.
 */
import { useState, type ReactElement } from 'react';
import { OVERLAY_COLOUR } from '@/city/palette';
import { useGameStore, useSim } from '@/state/store';
import type { OverlayId } from '@/simulation/types';
import type { PanelId as StorePanelId } from '@/state/store';

const OVERLAYS: { id: OverlayId; label: string }[] = [
  { id: 'electricity', label: 'Electricity load' },
  { id: 'water', label: 'Water pressure' },
  { id: 'traffic', label: 'Traffic flow' },
  { id: 'emergency_coverage', label: 'Emergency coverage' },
  { id: 'health_risk', label: 'Health risk' },
  { id: 'crime_patrol', label: 'Crime & patrol' },
  { id: 'trust', label: 'District trust' },
  { id: 'pollution', label: 'Pollution' },
  { id: 'maintenance', label: 'Maintenance condition' },
];

const BUTTONS: { panel: StorePanelId; icon: string; label: string }[] = [
  { panel: 'departments', icon: '▤', label: 'Departments' },
  { panel: 'policies', icon: '§', label: 'Policies' },
  { panel: 'log', icon: '☰', label: 'City log' },
  { panel: 'history', icon: '⧉', label: 'Incident history' },
  { panel: 'report', icon: '★', label: 'Tenure report' },
];

export function UtilityRail(): ReactElement {
  const overlay = useGameStore((s) => s.overlay);
  const setOverlay = useGameStore((s) => s.setOverlay);
  const openPanel = useGameStore((s) => s.openPanel);
  const togglePanel = useGameStore((s) => s.togglePanel);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const criticalCount = useSim(
    (sim) =>
      sim.incidents.filter(
        (i) =>
          i.resolvedTick === undefined && (i.severity === 'critical' || i.severity === 'citywide'),
      ).length,
    0,
  );

  return (
    <nav className="rail" aria-label="City tools">
      <div style={{ position: 'relative' }}>
        <button
          className="rail__btn"
          aria-expanded={overlayMenuOpen}
          aria-pressed={overlay !== null}
          aria-label="Map overlays"
          title="Map overlays"
          onClick={() => setOverlayMenuOpen(!overlayMenuOpen)}
        >
          ◈
        </button>
      </div>

      {overlayMenuOpen && (
        <div className="overlay-menu" role="group" aria-label="Overlay selection">
          <div className="overlay-menu__title">Overlay (one at a time)</div>
          <button
            className="overlay-option"
            aria-pressed={overlay === null}
            onClick={() => {
              setOverlay(null);
              setOverlayMenuOpen(false);
            }}
          >
            <span className="overlay-option__swatch" style={{ background: 'transparent' }} />
            None
          </button>
          {OVERLAYS.map((o) => (
            <button
              key={o.id}
              className="overlay-option"
              aria-pressed={overlay === o.id}
              onClick={() => {
                setOverlay(overlay === o.id ? null : o.id);
                setOverlayMenuOpen(false);
              }}
            >
              <span
                className="overlay-option__swatch"
                style={{ background: OVERLAY_COLOUR[o.id] ?? '#888' }}
              />
              {o.label}
            </button>
          ))}
        </div>
      )}

      <div className="rail__divider" />

      {BUTTONS.map((b) => (
        <div key={b.panel} style={{ position: 'relative' }}>
          <button
            className="rail__btn"
            aria-pressed={openPanel === b.panel}
            aria-label={b.label}
            title={b.label}
            onClick={() => togglePanel(b.panel)}
          >
            {b.icon}
          </button>
          {b.panel === 'departments' && criticalCount > 0 && (
            <span className="rail__badge" aria-label={`${criticalCount} critical incidents`}>
              {criticalCount}
            </span>
          )}
        </div>
      ))}

      <div className="rail__divider" />

      <button
        className="rail__btn"
        aria-pressed={openPanel === 'saves'}
        aria-label="Save and load"
        title="Save and load"
        onClick={() => togglePanel('saves')}
      >
        ⬓
      </button>
      <button
        className="rail__btn"
        aria-pressed={openPanel === 'settings'}
        aria-label="Settings"
        title="Settings"
        onClick={() => togglePanel('settings')}
      >
        ⚙
      </button>
      <button
        className="rail__btn"
        aria-pressed={openPanel === 'help'}
        aria-label="Controls and help"
        title="Controls and help"
        onClick={() => togglePanel('help')}
      >
        ?
      </button>
    </nav>
  );
}
