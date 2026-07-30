/**
 * Saves panel: autosave, three manual slots, export and import.
 */
import { useRef, useState, type ReactElement } from 'react';
import { MANUAL_SLOTS, storageAvailable, type SlotId } from '@/state/persistence';
import { useGameStore } from '@/state/store';
import { Panel } from '../shared';

function SlotRow({ slot, label }: { slot: SlotId; label: string }): ReactElement {
  const meta = useGameStore((s) => s.slots[slot]);
  const save = useGameStore((s) => s.save);
  const load = useGameStore((s) => s.load);
  const deleteSlot = useGameStore((s) => s.deleteSlot);
  const hasSim = useGameStore((s) => s.sim !== null);

  return (
    <div className="dept-card">
      <div className="dept-card__head">
        <span className="dept-card__name">{label}</span>
        {meta && <span className="chip">schema v{meta.schemaVersion}</span>}
      </div>
      {meta ? (
        <p className="panel__note">
          {meta.headline}
          <br />
          {meta.mode} · {meta.difficulty} · seed {meta.seed} ·{' '}
          {new Date(meta.savedAt).toLocaleString('en-GB')}
        </p>
      ) : (
        <p className="panel__note">Empty.</p>
      )}
      <div className="menu__row" style={{ marginBottom: 0 }}>
        {slot !== 'auto' && (
          <button className="btn" disabled={!hasSim} onClick={() => save(slot)}>
            Save here
          </button>
        )}
        <button className="btn btn--primary" disabled={!meta} onClick={() => load(slot)}>
          Load
        </button>
        <button className="btn btn--danger" disabled={!meta} onClick={() => deleteSlot(slot)}>
          Clear
        </button>
      </div>
    </div>
  );
}

export function SavesPanel(): ReactElement {
  const togglePanel = useGameStore((s) => s.togglePanel);
  const exportSave = useGameStore((s) => s.exportSave);
  const importSave = useGameStore((s) => s.importSave);
  const resetCity = useGameStore((s) => s.resetCity);
  const returnToMenu = useGameStore((s) => s.returnToMenu);
  const saveError = useGameStore((s) => s.saveError);
  const hasSim = useGameStore((s) => s.sim !== null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const available = storageAvailable();

  return (
    <Panel title="Saves" onClose={() => togglePanel('saves')}>
      {!available && (
        <p className="panel__note" style={{ color: 'var(--critical)', marginBottom: 12 }}>
          Browser storage is unavailable, so slots cannot be used. Export to a file instead.
        </p>
      )}
      {saveError && (
        <p className="panel__note" style={{ color: 'var(--critical)', marginBottom: 12 }}>
          {saveError}
        </p>
      )}

      <section className="panel__section">
        <h3 className="panel__section-title">Slots</h3>
        <div className="dept-grid">
          <SlotRow slot="auto" label="Autosave (every minute)" />
          {MANUAL_SLOTS.map((slot) => (
            <SlotRow key={slot} slot={slot} label={`Manual slot ${slot}`} />
          ))}
        </div>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Export and import</h3>
        <p className="panel__note" style={{ marginBottom: 10 }}>
          A save carries the seed and the generator state, so a reloaded city continues exactly as it
          would have.
        </p>
        <div className="menu__row">
          <button className="btn" disabled={!hasSim} onClick={exportSave}>
            Export to file
          </button>
          <button className="btn" onClick={() => fileInput.current?.click()}>
            Import from file
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            style={{ display: 'none' }}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              const text = await file.text();
              importSave(text);
              event.target.value = '';
            }}
          />
        </div>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Start over</h3>
        {confirmReset ? (
          <>
            <p className="panel__note" style={{ marginBottom: 10, color: 'var(--critical)' }}>
              This clears every slot including the autosave. It cannot be undone.
            </p>
            <div className="menu__row">
              <button className="btn btn--danger" onClick={resetCity}>
                Yes, delete everything
              </button>
              <button className="btn" onClick={() => setConfirmReset(false)}>
                Cancel
              </button>
            </div>
          </>
        ) : (
          <div className="menu__row">
            <button className="btn" onClick={returnToMenu}>
              Return to menu
            </button>
            <button className="btn btn--danger" onClick={() => setConfirmReset(true)}>
              Reset city and clear all saves
            </button>
          </div>
        )}
      </section>
    </Panel>
  );
}
