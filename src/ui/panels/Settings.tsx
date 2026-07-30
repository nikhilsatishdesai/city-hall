/**
 * Settings: quality presets, accessibility and audio.
 */
import type { ReactElement } from 'react';
import { useGameStore } from '@/state/store';
import { Panel, Slider } from '../shared';
import type { Preferences } from '@/state/persistence';

const QUALITY: { id: Preferences['quality']; label: string; detail: string }[] = [
  { id: 'auto', label: 'Auto', detail: 'Full effects; a good default on modern hardware.' },
  { id: 'high', label: 'High', detail: 'Shadows, full particle counts and antialiasing.' },
  { id: 'medium', label: 'Medium', detail: 'Smaller shadow maps, roughly half the particles.' },
  { id: 'low', label: 'Low', detail: 'No shadows or rain, no ambient traffic or pedestrians.' },
];

export function SettingsPanel(): ReactElement {
  const togglePanel = useGameStore((s) => s.togglePanel);
  const prefs = useGameStore((s) => s.prefs);
  const setPrefs = useGameStore((s) => s.setPrefs);

  return (
    <Panel title="Settings" onClose={() => togglePanel('settings')}>
      <section className="panel__section">
        <h3 className="panel__section-title">Graphics quality</h3>
        <div className="mode-grid">
          {QUALITY.map((q) => (
            <button
              key={q.id}
              className="mode-card"
              aria-pressed={prefs.quality === q.id}
              onClick={() => setPrefs({ quality: q.id })}
            >
              <span className="mode-card__name">{q.label}</span>
              <span className="mode-card__desc">{q.detail}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Accessibility</h3>
        <div className="custom-grid">
          <label className="slider-row" style={{ gridColumn: '1 / -1' }}>
            <input
              type="checkbox"
              checked={prefs.reducedMotion}
              onChange={(e) => setPrefs({ reducedMotion: e.target.checked })}
            />
            <span>Reduced motion — camera snaps instead of gliding, rain and shimmer are off</span>
          </label>
          <label className="slider-row" style={{ gridColumn: '1 / -1' }}>
            <input
              type="checkbox"
              checked={prefs.highContrast}
              onChange={(e) => setPrefs({ highContrast: e.target.checked })}
            />
            <span>High contrast interface</span>
          </label>
          <label className="slider-row" style={{ gridColumn: '1 / -1' }}>
            <input
              type="checkbox"
              checked={prefs.colourBlindPatterns}
              onChange={(e) => setPrefs({ colourBlindPatterns: e.target.checked })}
            />
            <span>
              Colour-independent cues — hatch patterns on meters and bar markers on map overlays
            </span>
          </label>
          <div style={{ gridColumn: '1 / -1' }}>
            <Slider
              label="Text size"
              value={Math.round(prefs.textScale * 100)}
              min={85}
              max={140}
              step={5}
              format={(v) => `${v}%`}
              onChange={(v) => setPrefs({ textScale: v / 100 })}
            />
          </div>
        </div>
        <p className="panel__note">
          Every status cue pairs colour with a label, a shape or a pattern, so nothing in the
          interface depends on hue alone. The simulation can always be paused.
        </p>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Audio</h3>
        <div className="custom-grid">
          <label className="slider-row" style={{ gridColumn: '1 / -1' }}>
            <input
              type="checkbox"
              checked={!prefs.muted}
              onChange={(e) => setPrefs({ muted: !e.target.checked })}
            />
            <span>Enable sound</span>
          </label>
          <div style={{ gridColumn: '1 / -1' }}>
            <Slider
              label="Master"
              value={Math.round(prefs.master * 100)}
              min={0}
              max={100}
              step={5}
              format={(v) => `${v}%`}
              onChange={(v) => setPrefs({ master: v / 100 })}
            />
            <Slider
              label="Ambience"
              value={Math.round(prefs.ambience * 100)}
              min={0}
              max={100}
              step={5}
              format={(v) => `${v}%`}
              onChange={(v) => setPrefs({ ambience: v / 100 })}
            />
            <Slider
              label="Effects"
              value={Math.round(prefs.effects * 100)}
              min={0}
              max={100}
              step={5}
              format={(v) => `${v}%`}
              onChange={(v) => setPrefs({ effects: v / 100 })}
            />
          </div>
        </div>
        <p className="panel__note">
          Audio is a synthesised ambience layer — a low city hum, rain, and alert tones. Nothing in
          the game requires sound to understand.
        </p>
      </section>
    </Panel>
  );
}

export function HelpPanel(): ReactElement {
  const togglePanel = useGameStore((s) => s.togglePanel);
  return (
    <Panel title="Controls & how the city works" onClose={() => togglePanel('help')}>
      <section className="panel__section">
        <h3 className="panel__section-title">Camera</h3>
        <div className="table-scroll">
          <table className="table">
            <tbody>
              <tr>
                <td>Drag</td>
                <td>Orbit the city</td>
              </tr>
              <tr>
                <td>Wheel or pinch</td>
                <td>Zoom from full board to a single building</td>
              </tr>
              <tr>
                <td>Arrow keys</td>
                <td>Rotate and tilt</td>
              </tr>
              <tr>
                <td>+ / −</td>
                <td>Zoom</td>
              </tr>
              <tr>
                <td>Click</td>
                <td>Select a building or incident marker</td>
              </tr>
              <tr>
                <td>Double-click</td>
                <td>Focus the district</td>
              </tr>
              <tr>
                <td>F</td>
                <td>Frame the current selection</td>
              </tr>
              <tr>
                <td>R</td>
                <td>Reset the camera</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Simulation</h3>
        <div className="table-scroll">
          <table className="table">
            <tbody>
              <tr>
                <td>Space</td>
                <td>Pause and resume</td>
              </tr>
              <tr>
                <td>1 / 2 / 3</td>
                <td>1×, 2× and 4× speed</td>
              </tr>
              <tr>
                <td>Esc</td>
                <td>Close the open panel</td>
              </tr>
              <tr>
                <td>Tab</td>
                <td>Move through the interface; every control is reachable</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="panel__note">
          Speed changes how fast time passes, never what happens. The same seed and the same
          decisions at the same moments always produce the same city.
        </p>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">How to read the city</h3>
        <ul className="fact-list">
          <li>Dark buildings and dead traffic signals mean the grid is failing there.</li>
          <li>Wet roads and a rising water jet mean a burst main; blue sheets mean flooding.</li>
          <li>Red wash on a road means congestion. Barriers mean it is closed.</li>
          <li>Smoke and flame mean fire; a pulsing red beacon means the hospital is over capacity.</li>
          <li>Refuse sacks appear on pavements when collection fails.</li>
          <li>
            A loose teal crowd with placards is a lawful assembly. A tight red agitated crowd is
            disorder. Blue barriers appear only when you have deployed them.
          </li>
          <li>Scaffolding means work is under way; a teal badge means an upgrade is complete.</li>
        </ul>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">The bargain</h3>
        <p className="panel__note">
          Every response protects one value and pressures another. Emergency powers restore order and
          cost civil liberties every day they stay in force. Emergency procurement is the fastest tool
          you have and the most common route to a corruption scandal. Preventive maintenance does
          nothing visible today and is the only thing that makes the next shock survivable.
        </p>
      </section>
    </Panel>
  );
}
