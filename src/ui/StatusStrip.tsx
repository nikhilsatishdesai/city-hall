/**
 * Compact status strip: the five headline indicators, each opening a detail view.
 */
import type { ReactElement } from 'react';
import { statusStrip } from '@/simulation/selectors';
import { useGameStore, useSim } from '@/state/store';
import { BandLabel, Meter } from './shared';

/** Which panel each indicator opens when selected. */
const TARGET_PANEL: Record<string, 'departments' | 'report' | 'policies'> = {
  infrastructure: 'departments',
  emergency: 'departments',
  trust: 'report',
  safety: 'policies',
  finance: 'report',
};

export function StatusStrip(): ReactElement {
  const content = useGameStore((s) => s.content);
  const togglePanel = useGameStore((s) => s.togglePanel);
  const values = useSim(
    (sim) => statusStrip(sim, content),
    [] as ReturnType<typeof statusStrip>,
  );

  if (values.length === 0) return <div />;

  return (
    <div className="status-strip" role="group" aria-label="City status">
      {values.map((v) => (
        <button
          key={v.id}
          className="status-cell"
          onClick={() => togglePanel(TARGET_PANEL[v.id] ?? 'departments')}
          title={v.hint}
        >
          <span className="status-cell__head">
            <span className="status-cell__label">{v.label}</span>
            <span className="status-cell__value">{Math.round(v.value)}</span>
          </span>
          <Meter value={v.value} inverted={v.inverted} label={`${v.label} ${Math.round(v.value)} of 100`} />
          <BandLabel value={v.value} inverted={v.inverted} />
        </button>
      ))}
    </div>
  );
}
