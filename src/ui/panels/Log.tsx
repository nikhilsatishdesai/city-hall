/**
 * City log and incident history.
 *
 * The log is the running narrative the simulation writes for itself; the history
 * is the audit trail that explains why later incidents happened.
 */
import { useState, type ReactElement } from 'react';
import { formatClock, formatDuration, simDate } from '@/simulation/clock';
import { useGameStore, useSim } from '@/state/store';
import { Panel, SeverityPill, formatMoney } from '../shared';
import type { LogKind } from '@/simulation/types';

const KIND_FILTERS: { id: LogKind | 'all'; label: string }[] = [
  { id: 'all', label: 'Everything' },
  { id: 'incident', label: 'Incidents' },
  { id: 'escalation', label: 'Escalations' },
  { id: 'resolution', label: 'Resolutions' },
  { id: 'action', label: 'Actions' },
  { id: 'law', label: 'Law & order' },
  { id: 'policy', label: 'Policy' },
  { id: 'budget', label: 'Budget' },
  { id: 'weather', label: 'Weather' },
  { id: 'milestone', label: 'Milestones' },
];

export function LogPanel(): ReactElement {
  const content = useGameStore((s) => s.content);
  const togglePanel = useGameStore((s) => s.togglePanel);
  const [filter, setFilter] = useState<LogKind | 'all'>('all');
  const entries = useSim(
    (sim) =>
      sim.log
        .slice()
        .reverse()
        .filter((e) => filter === 'all' || e.kind === filter)
        .map((e) => ({ ...e })),
    [],
  );

  return (
    <Panel title="City log" onClose={() => togglePanel('log')}>
      <div className="menu__row" style={{ marginBottom: 12 }}>
        {KIND_FILTERS.map((f) => (
          <button
            key={f.id}
            className="btn"
            aria-pressed={filter === f.id}
            style={
              filter === f.id
                ? { background: 'var(--accent)', borderColor: 'var(--accent)', color: '#08110f' }
                : undefined
            }
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="log-list">
        {entries.length === 0 ? (
          <p className="panel__note">Nothing logged yet.</p>
        ) : (
          entries.map((e) => {
            const date = simDate(e.tick, content.meta.simulationStart);
            return (
              <div className={`log-entry log-entry--${e.kind}`} key={e.id}>
                <span className="log-entry__time">
                  D{date.day} {formatClock(date)}
                </span>
                <span className="log-entry__kind">{e.kind}</span>
                <span className="log-entry__text">{e.text}</span>
              </div>
            );
          })
        )}
      </div>
    </Panel>
  );
}

export function HistoryPanel(): ReactElement {
  const content = useGameStore((s) => s.content);
  const togglePanel = useGameStore((s) => s.togglePanel);
  const history = useSim((sim) => sim.log.length >= 0 ? sim.history.slice().reverse() : [], []);
  const stats = useSim(
    (sim) => ({
      detected: sim.stats.incidentsDetected,
      resolved: sim.stats.incidentsResolved,
      prevented: sim.stats.incidentsPrevented,
      escalated: sim.stats.incidentsEscalated,
      cascades: sim.stats.cascadesTriggered,
      totalSpend: sim.stats.totalSpend,
      emergencySpend: sim.stats.emergencySpend,
      emergencyPowers: sim.stats.emergencyPowersUsed,
    }),
    null,
  );

  return (
    <Panel title="Incident history" onClose={() => togglePanel('history')}>
      {stats && (
        <section className="panel__section">
          <h3 className="panel__section-title">Record</h3>
          <div className="table-scroll">
            <table className="table">
              <tbody>
                <tr>
                  <td>Incidents detected</td>
                  <td className="num">{stats.detected}</td>
                  <td>Resolved</td>
                  <td className="num">{stats.resolved}</td>
                </tr>
                <tr>
                  <td>Prevented while still developing</td>
                  <td className="num">{stats.prevented}</td>
                  <td>Escalations</td>
                  <td className="num">{stats.escalated}</td>
                </tr>
                <tr>
                  <td>Cascade chains started</td>
                  <td className="num">{stats.cascades}</td>
                  <td>Emergency powers used</td>
                  <td className="num">{stats.emergencyPowers}</td>
                </tr>
                <tr>
                  <td>Total spend on responses</td>
                  <td className="num">{formatMoney(stats.totalSpend)}</td>
                  <td>Of which emergency</td>
                  <td className="num">{formatMoney(stats.emergencySpend)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="panel__section">
        <h3 className="panel__section-title">Closed incidents ({history.length})</h3>
        {history.length === 0 ? (
          <p className="panel__note">
            No incident has run its course yet. This log will record what you did and what it left
            behind.
          </p>
        ) : (
          <div className="log-list">
            {history.map((h) => {
              const date = simDate(h.detectedTick, content.meta.simulationStart);
              const duration =
                h.resolvedTick !== undefined ? formatDuration(h.resolvedTick - h.detectedTick) : '—';
              return (
                <div className="dept-card" key={h.incidentId} style={{ marginBottom: 8 }}>
                  <div className="dept-card__head">
                    <span className="dept-card__name">{h.name}</span>
                    <SeverityPill severity={h.peakSeverity} />
                    <span className="dept-metric__value">
                      {content.districtById[h.districtId]?.name}
                    </span>
                  </div>
                  <p className="panel__note">
                    Detected day {date.day} at {formatClock(date)} · lasted {duration} ·{' '}
                    {h.resolution ? h.resolution.replace('_', ' ') : 'ongoing'} · spend{' '}
                    {formatMoney(h.spend)}
                  </p>
                  {h.actions.length > 0 && (
                    <div className="chip-row">
                      {h.actions.map((a, i) => (
                        <span className="chip" key={`${a.actionId}-${i}`}>
                          {a.name}
                        </span>
                      ))}
                    </div>
                  )}
                  {h.persistentEffects.length > 0 && (
                    <div className="chip-row">
                      {h.persistentEffects.map((p) => (
                        <span className="chip chip--risk" key={p}>
                          Left behind: {p}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </Panel>
  );
}
