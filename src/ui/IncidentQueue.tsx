/**
 * Incident queue: collapsible, sorted by severity then escalation deadline.
 */
import { useMemo, type ReactElement } from 'react';
import { formatDuration } from '@/simulation/clock';
import { incidentCards, type IncidentCard } from '@/simulation/selectors';
import { useGameStore, useSim } from '@/state/store';
import { SeverityPill } from './shared';

function Card({ card, selected }: { card: IncidentCard; selected: boolean }): ReactElement {
  const focusIncident = useGameStore((s) => s.focusIncident);
  const { incident } = card;
  const urgent = card.minutesToEscalation < 60 && !incident.stabilised;

  return (
    <button
      className={`incident-card incident-card--${incident.severity}`}
      aria-current={selected}
      onClick={() => focusIncident(incident.id)}
    >
      <span className="incident-card__top">
        <span className="incident-card__name">{incident.name}</span>
        <SeverityPill severity={incident.severity} />
      </span>
      <span className="incident-card__meta">
        <span>{card.districtName}</span>
        <span aria-hidden="true">·</span>
        {incident.stabilised ? (
          <span className="escalation">Stabilised</span>
        ) : (
          <span className={`escalation${urgent ? ' escalation--urgent' : ''}`}>
            {card.minutesToEscalation === Number.MAX_SAFE_INTEGER
              ? '—'
              : `Escalates in ${formatDuration(card.minutesToEscalation)}`}
          </span>
        )}
      </span>
      {card.uncertainty && <span className="uncertainty">{card.uncertainty}</span>}
      {incident.earlyWarning && incident.severity === 'developing' && (
        <span className="incident-card__meta">
          <span style={{ color: 'var(--good)' }}>Early warning — cheap to prevent now</span>
        </span>
      )}
      {incident.crowd && (
        <span className="incident-card__meta">
          <span>
            {incident.crowd.size.toLocaleString('en-GB')} people ·{' '}
            {incident.crowd.mood === 'peaceful'
              ? 'lawful assembly'
              : incident.crowd.mood === 'tense'
                ? 'tense'
                : 'disorder'}
          </span>
        </span>
      )}
    </button>
  );
}

export function IncidentQueue(): ReactElement {
  const content = useGameStore((s) => s.content);
  const open = useGameStore((s) => s.incidentQueueOpen);
  const setOpen = useGameStore((s) => s.setIncidentQueueOpen);
  const focusedId = useGameStore((s) => s.focusedIncidentId);
  const cards = useSim((sim) => incidentCards(sim, content), [] as IncidentCard[]);

  const counts = useMemo(() => {
    let critical = 0;
    for (const c of cards) {
      if (c.incident.severity === 'critical' || c.incident.severity === 'citywide') critical += 1;
    }
    return { total: cards.length, critical };
  }, [cards]);

  return (
    <aside className={`queue${open ? '' : ' queue--collapsed'}`} aria-label="Incident queue">
      <div className="queue__head">
        <span className="queue__title">
          Incidents ({counts.total}
          {counts.critical > 0 ? `, ${counts.critical} critical` : ''})
        </span>
        <button
          className="icon-btn"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-label={open ? 'Collapse incident queue' : 'Expand incident queue'}
        >
          {open ? '▾' : '▴'}
        </button>
      </div>
      {open && (
        <div className="queue__list">
          {cards.length === 0 ? (
            <p className="queue__empty">
              Nothing needs your attention right now.
              <br />
              Use this time to fund maintenance and prevention.
            </p>
          ) : (
            cards.map((card) => (
              <Card key={card.incident.id} card={card} selected={card.incident.id === focusedId} />
            ))
          )}
        </div>
      )}
    </aside>
  );
}
