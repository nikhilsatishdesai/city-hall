/**
 * Context dock.
 *
 * Appears when a building, district or incident is selected. For an incident it
 * shows what is known, what is suspected, which systems are affected, what is at
 * risk downstream, and the available responses with their predicted trade-offs.
 */
import { useMemo, type ReactElement } from 'react';
import { formatDuration } from '@/simulation/clock';
import { dependencySummary, incidentCards } from '@/simulation/selectors';
import { departmentActions, offeredActions, type OfferedAction } from '@/simulation/actions';
import { crimeBreakdown } from '@/simulation/law-order';
import { useGameStore, useSim } from '@/state/store';
import type { DistrictId, SystemId } from '@/simulation/types';
import { Meter, SeverityPill, formatMoney } from './shared';
import { ACTION_CLASS_LABEL, PHILOSOPHY_LABEL, predictAction } from './predictions';

/* ------------------------------------------------------------------ *
 * Action button
 * ------------------------------------------------------------------ */

function ActionButton({
  offered,
  incidentId,
  districtId,
  buildingId,
}: {
  offered: OfferedAction;
  incidentId?: string;
  districtId?: DistrictId;
  buildingId?: string;
}): ReactElement {
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);
  const { action, availability } = offered;
  const prediction = useMemo(() => predictAction(action), [action]);

  return (
    <button
      className="action"
      disabled={!availability.available}
      onClick={() =>
        dispatchCommand({
          t: 'executeAction',
          actionId: action.id,
          incidentId,
          districtId,
          buildingId,
        })
      }
      title={availability.reason ?? action.content.blurb}
    >
      <span className="action__head">
        <span className="action__name">{action.name}</span>
        <span className={`action__class action__class--${action.class}`}>
          {ACTION_CLASS_LABEL[action.class] ?? action.class}
        </span>
        <span className="action__cost">{action.cost > 0 ? formatMoney(action.cost) : 'Free'}</span>
      </span>
      <span className="action__blurb">{action.content.blurb}</span>
      <span className="prediction">
        {prediction.rows.map((row) => (
          <span className="prediction__row" key={row.label}>
            <span className="prediction__label">{row.label}:</span>
            <span className={`prediction__value prediction__value--${row.tone}`}>{row.value}</span>
          </span>
        ))}
        {prediction.notes.map((note) => (
          <span className="prediction__note" key={note}>
            {note}
          </span>
        ))}
        <span className="prediction__note">
          Approach: {PHILOSOPHY_LABEL[action.content.philosophy] ?? action.content.philosophy}
        </span>
      </span>
      {!availability.available && availability.reason && (
        <span className="action__reason">{availability.reason}</span>
      )}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * Work orders
 * ------------------------------------------------------------------ */

function WorkOrders({ filter }: { filter?: (id: string | undefined) => boolean }): ReactElement | null {
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);
  const tick = useSim((sim) => sim.tick, 0);
  const orders = useSim(
    (sim) =>
      sim.workOrders
        .filter((o) => !o.cancelled && (!filter || filter(o.incidentId ?? o.buildingId ?? o.districtId)))
        .map((o) => ({
          id: o.id,
          label: o.label,
          completeTick: o.completeTick,
          startTick: o.startTick,
        })),
    [] as { id: string; label: string; completeTick: number; startTick: number }[],
  );

  if (orders.length === 0) return null;

  return (
    <div className="dock__col">
      <span className="dock__col-title">Work in progress</span>
      {orders.map((o) => {
        const total = Math.max(1, o.completeTick - o.startTick);
        const done = Math.max(0, Math.min(total, tick - o.startTick));
        return (
          <div className="work-order" key={o.id}>
            <span className="work-order__head">
              <span className="work-order__name">{o.label}</span>
              <span>{formatDuration(Math.max(0, o.completeTick - tick))} left</span>
              <button
                className="work-order__cancel"
                onClick={() => dispatchCommand({ t: 'cancelWorkOrder', workOrderId: o.id })}
              >
                Cancel
              </button>
            </span>
            <Meter value={(done / total) * 100} label={`${o.label} progress`} />
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Incident view
 * ------------------------------------------------------------------ */

function IncidentView({ incidentId }: { incidentId: string }): ReactElement | null {
  const content = useGameStore((s) => s.content);
  const card = useSim(
    (sim) => incidentCards(sim, content).find((c) => c.incident.id === incidentId) ?? null,
    null,
  );
  const actions = useSim(
    (sim) => {
      const inc = sim.incidents.find((i) => i.id === incidentId && i.resolvedTick === undefined);
      return inc ? offeredActions(sim, content, inc) : [];
    },
    [] as OfferedAction[],
  );

  if (!card) return null;
  const { incident } = card;

  return (
    <>
      <div className="dock__col">
        <span className="dock__col-title">What is known</span>
        <ul className="fact-list">
          {incident.knownFacts.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        <span className="dock__col-title">Suspected causes</span>
        <ul className="fact-list">
          {incident.suspectedCauses.map((f) => (
            <li key={f}>{f}</li>
          ))}
        </ul>
        {card.uncertainty && (
          <p className="panel__note uncertainty">
            {card.uncertainty} — diagnosis is {Math.round(incident.confidence * 100)}% confident and
            improving.
          </p>
        )}
      </div>

      <div className="dock__col">
        <span className="dock__col-title">Affected systems</span>
        <div className="chip-row">
          {card.affectedSystemNames.map((n) => (
            <span className="chip chip--system" key={n}>
              {n}
            </span>
          ))}
        </div>
        <span className="dock__col-title">Downstream risks raised</span>
        <div className="chip-row">
          {card.downstreamNames.length === 0 ? (
            <span className="chip">None recorded</span>
          ) : (
            card.downstreamNames.map((n) => (
              <span className="chip chip--risk" key={n}>
                {n}
              </span>
            ))
          )}
        </div>
        {incident.crowd && (
          <>
            <span className="dock__col-title">Assembly</span>
            <div className="dept-metrics">
              <div className="dept-metric">
                <span className="dept-metric__row">
                  <span className="dept-metric__label">People</span>
                  <span className="dept-metric__value">
                    {incident.crowd.size.toLocaleString('en-GB')}
                  </span>
                </span>
              </div>
              <div className="dept-metric">
                <span className="dept-metric__row">
                  <span className="dept-metric__label">Mood</span>
                  <span className="dept-metric__value">{incident.crowd.mood}</span>
                </span>
              </div>
              <div className="dept-metric">
                <span className="dept-metric__row">
                  <span className="dept-metric__label">Policing</span>
                  <span className="dept-metric__value">{incident.crowd.policePosture}</span>
                </span>
              </div>
              <div className="dept-metric">
                <span className="dept-metric__row">
                  <span className="dept-metric__label">Negotiated</span>
                  <span className="dept-metric__value">
                    {incident.crowd.negotiated ? 'yes' : 'not yet'}
                  </span>
                </span>
              </div>
            </div>
            <p className="panel__note">
              {incident.tags.includes('peaceful')
                ? 'This is a lawful assembly. It will not escalate on its own — only grievance, misinformation or heavy-handed policing can push it there.'
                : 'Tension is elevated. Negotiation and a protected emergency route reduce the risk; force raises it.'}
            </p>
          </>
        )}
        <span className="dock__col-title">Committed so far</span>
        <p className="panel__note">
          {formatMoney(incident.spend)} across {incident.responses.length} response
          {incident.responses.length === 1 ? '' : 's'}. Containment{' '}
          {Math.round(incident.containment * 100)}%.
        </p>
        <WorkOrders filter={(id) => id === incidentId} />
      </div>

      <div className="dock__col">
        <span className="dock__col-title">Responses ({actions.filter((a) => a.availability.available).length} available)</span>
        <div className="action-list">
          {actions.map((offered) => (
            <ActionButton key={offered.action.id} offered={offered} incidentId={incidentId} />
          ))}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * Building view
 * ------------------------------------------------------------------ */

function BuildingView({ buildingId }: { buildingId: string }): ReactElement | null {
  const content = useGameStore((s) => s.content);
  const building = content.buildingById[buildingId];
  const state = useSim(
    (sim) => {
      const b = sim.buildings[buildingId];
      return b
        ? {
            condition: b.condition,
            staffing: b.staffing,
            capacity: b.capacity,
            visual: b.visual,
            powered: b.powered,
            upgrades: b.upgrades.length,
            incidentIds: b.incidentIds,
          }
        : null;
    },
    null,
  );
  const districtService = useSim(
    (sim) => (building ? sim.districts[building.district]!.service : null),
    null,
  );
  const actions = useSim(
    (sim) => {
      if (!building) return [];
      // Offer this building's linked departments' standalone actions.
      const out: OfferedAction[] = [];
      for (const systemId of building.systemLinks) {
        out.push(...departmentActions(sim, content, systemId, building.district));
      }
      // De-duplicate while keeping the first occurrence.
      const seen = new Set<string>();
      return out.filter((o) => (seen.has(o.action.id) ? false : (seen.add(o.action.id), true)));
    },
    [] as OfferedAction[],
  );

  if (!building || !state) return null;

  return (
    <>
      <div className="dock__col">
        <span className="dock__col-title">Condition</span>
        <div className="dept-metrics">
          {(
            [
              ['Condition', state.condition],
              ['Staffing', state.staffing],
              ['Capacity', state.capacity],
            ] as const
          ).map(([label, value]) => (
            <div className="dept-metric" key={label}>
              <span className="dept-metric__row">
                <span className="dept-metric__label">{label}</span>
                <span className="dept-metric__value">{Math.round(value)}</span>
              </span>
              <Meter value={value} label={`${label} ${Math.round(value)}`} />
            </div>
          ))}
        </div>
        <span className="dock__col-title">State</span>
        <div className="chip-row">
          <span className="chip">{state.visual.replace('_', ' ')}</span>
          {state.upgrades > 0 && <span className="chip chip--system">{state.upgrades} upgrade(s)</span>}
          {building.backup && <span className="chip">backup power</span>}
          {state.incidentIds.length > 0 && (
            <span className="chip chip--risk">{state.incidentIds.length} active incident(s)</span>
          )}
        </div>
      </div>

      <div className="dock__col">
        <span className="dock__col-title">Service in this district</span>
        {districtService &&
          building.systemLinks.map((systemId) => (
            <div className="dept-metric" key={systemId}>
              <span className="dept-metric__row">
                <span className="dept-metric__label">{content.systemById[systemId]?.name}</span>
                <span className="dept-metric__value">{Math.round(districtService[systemId])}</span>
              </span>
              <Meter value={districtService[systemId]} label={`${systemId} service`} />
            </div>
          ))}
        <WorkOrders filter={(id) => id === buildingId} />
      </div>

      <div className="dock__col">
        <span className="dock__col-title">Available here</span>
        <div className="action-list">
          {actions.length === 0 ? (
            <p className="panel__note">
              No department action applies to this building directly. Use the Departments panel for
              citywide work.
            </p>
          ) : (
            actions.map((offered) => (
              <ActionButton
                key={offered.action.id}
                offered={offered}
                districtId={building.district}
                buildingId={buildingId}
              />
            ))
          )}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * District view
 * ------------------------------------------------------------------ */

function DistrictView({ districtId }: { districtId: DistrictId }): ReactElement | null {
  const content = useGameStore((s) => s.content);
  const setPatrolShare = useGameStore((s) => s.setPatrolShare);
  const district = content.districtById[districtId];
  const state = useSim(
    (sim) => {
      const d = sim.districts[districtId];
      if (!d) return null;
      return {
        trust: d.trust,
        crime: d.crimePressure,
        disorder: d.disorder,
        grievance: d.grievance,
        patrol: d.patrolCoverage,
        patrolShare: d.patrolShare,
        outage: d.outage,
        flooding: d.flooding,
        waste: d.waste,
        pollution: d.pollution,
        darkness: d.darkness,
        congestion: d.congestion,
        hospitalPressure: d.hospitalPressure,
        commercial: d.commercialActivity,
        unemployment: d.unemployment,
        service: { ...d.service },
      };
    },
    null,
  );
  const crime = useSim((sim) => crimeBreakdown(sim, districtId, content), null);
  const actions = useSim(
    (sim) => {
      const seen = new Set<string>();
      const out: OfferedAction[] = [];
      for (const systemId of ['law_order', 'electricity', 'water', 'mobility', 'health', 'fire_disaster'] as SystemId[]) {
        for (const offered of departmentActions(sim, content, systemId, districtId)) {
          if (!offered.action.content.needsDistrict) continue;
          if (seen.has(offered.action.id)) continue;
          seen.add(offered.action.id);
          out.push(offered);
        }
      }
      return out;
    },
    [] as OfferedAction[],
  );

  if (!district || !state) return null;

  return (
    <>
      <div className="dock__col">
        <span className="dock__col-title">Local conditions</span>
        <div className="dept-metrics">
          {(
            [
              ['Trust', state.trust, false],
              ['Crime pressure', state.crime, true],
              ['Disorder', state.disorder, true],
              ['Grievance', state.grievance, true],
              ['Congestion', state.congestion, true],
              ['Waste', state.waste, true],
              ['Pollution', state.pollution, true],
              ['Unlit streets', state.darkness, true],
              ['Hospital pressure', state.hospitalPressure, true],
              ['Local trade', state.commercial, false],
            ] as const
          ).map(([label, value, inverted]) => (
            <div className="dept-metric" key={label}>
              <span className="dept-metric__row">
                <span className="dept-metric__label">{label}</span>
                <span className="dept-metric__value">{Math.round(value)}</span>
              </span>
              <Meter value={value} inverted={inverted} label={`${label} ${Math.round(value)}`} />
            </div>
          ))}
        </div>
      </div>

      <div className="dock__col">
        <span className="dock__col-title">Why crime is at this level</span>
        {crime && (
          <div className="dept-metrics">
            {(
              [
                ['Hardship', crime.hardship, true],
                ['Opportunity', crime.opportunity, true],
                ['Organised influence', crime.organised, true],
                ['Suppression', crime.suppression, false],
                ['Reporting', crime.reporting, false],
              ] as const
            ).map(([label, value, inverted]) => (
              <div className="dept-metric" key={label}>
                <span className="dept-metric__row">
                  <span className="dept-metric__label">{label}</span>
                  <span className="dept-metric__value">{Math.round(value)}</span>
                </span>
                <Meter value={value} inverted={inverted} label={label} />
              </div>
            ))}
          </div>
        )}
        <span className="dock__col-title">Patrol allocation</span>
        <p className="panel__note">
          Patrol strength is a fixed pool. Raising this district thins another.
        </p>
        <div className="slider-row">
          <label htmlFor="patrol-share">Share</label>
          <input
            id="patrol-share"
            type="range"
            min={2}
            max={60}
            step={1}
            value={Math.round(state.patrolShare * 100)}
            onChange={(e) => setPatrolShare(districtId, Number(e.target.value) / 100)}
          />
          <output htmlFor="patrol-share">{Math.round(state.patrolShare * 100)}%</output>
        </div>
        <div className="dept-metric">
          <span className="dept-metric__row">
            <span className="dept-metric__label">Coverage achieved</span>
            <span className="dept-metric__value">{Math.round(state.patrol)}</span>
          </span>
          <Meter value={state.patrol} label="Patrol coverage" />
        </div>
      </div>

      <div className="dock__col">
        <span className="dock__col-title">District actions</span>
        <div className="action-list">
          {actions.map((offered) => (
            <ActionButton key={offered.action.id} offered={offered} districtId={districtId} />
          ))}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ *
 * Dock shell
 * ------------------------------------------------------------------ */

function SystemDependencies({ systemId }: { systemId: SystemId }): ReactElement | null {
  const content = useGameStore((s) => s.content);
  const summary = useSim((sim) => dependencySummary(sim, content, systemId), null);
  if (!summary) return null;
  return (
    <div className="dock__col">
      <span className="dock__col-title">Depends on</span>
      {summary.upstream.length === 0 ? (
        <p className="panel__note">Nothing — this is an upstream system.</p>
      ) : (
        summary.upstream.map((u) => (
          <span className={`dependency${u.failing ? ' dependency--failing'.trim() : ''}`} key={u.id}>
            <span className="dependency__arrow">←</span> {u.name} ({Math.round(u.serviceQuality)})
          </span>
        ))
      )}
      <span className="dock__col-title">Feeds</span>
      {summary.downstream.map((d) => (
        <span className={`dependency${d.atRisk ? ' dependency--failing' : ''}`} key={d.id}>
          <span className="dependency__arrow">→</span> {d.name} ({Math.round(d.serviceQuality)})
        </span>
      ))}
    </div>
  );
}

export function ContextDock(): ReactElement | null {
  const selection = useGameStore((s) => s.selection);
  const select = useGameStore((s) => s.select);
  const content = useGameStore((s) => s.content);
  const requestCamera = useGameStore((s) => s.requestCamera);

  const title = useSim(
    (sim) => {
      switch (selection.kind) {
        case 'building':
          return content.buildingById[selection.id]?.name ?? 'Building';
        case 'district':
          return content.districtById[selection.id]?.name ?? 'District';
        case 'incident': {
          const inc = sim.incidents.find((i) => i.id === selection.id);
          return inc ? inc.name : 'Incident';
        }
        default:
          return '';
      }
    },
    '',
  );

  const subtitle = useSim(
    (sim) => {
      if (selection.kind === 'building') {
        const b = content.buildingById[selection.id];
        return b ? `${content.districtById[b.district]?.name} · ${b.type.replace('_', ' ')}` : '';
      }
      if (selection.kind === 'incident') {
        const inc = sim.incidents.find((i) => i.id === selection.id);
        return inc ? `${inc.target.label} · ${inc.category.replace('_', ' ')}` : '';
      }
      if (selection.kind === 'district') {
        const d = content.districtById[selection.id];
        return d ? `${Math.round(d.populationShare * 100)}% of the population` : '';
      }
      return '';
    },
    '',
  );

  const severity = useSim(
    (sim) =>
      selection.kind === 'incident'
        ? (sim.incidents.find((i) => i.id === selection.id)?.severity ?? null)
        : null,
    null,
  );

  const primarySystem = useSim(
    (sim) =>
      selection.kind === 'incident'
        ? (sim.incidents.find((i) => i.id === selection.id)?.primarySystem ?? null)
        : null,
    null,
  );

  if (selection.kind === 'none' || selection.kind === 'road') return null;

  return (
    <section className="dock" aria-label="Selection details">
      <div className="dock__head">
        <span className="dock__title">{title}</span>
        {severity && <SeverityPill severity={severity} />}
        <span className="dock__subtitle">{subtitle}</span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {selection.kind === 'building' && (
            <button
              className="icon-btn"
              onClick={() => requestCamera({ kind: 'building', id: selection.id })}
              title="Frame this building (F)"
              aria-label="Frame this building"
            >
              ⊙
            </button>
          )}
          <button
            className="icon-btn"
            onClick={() => select({ kind: 'none' })}
            aria-label="Close details"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="dock__body">
        {selection.kind === 'incident' && <IncidentView incidentId={selection.id} />}
        {selection.kind === 'building' && <BuildingView buildingId={selection.id} />}
        {selection.kind === 'district' && <DistrictView districtId={selection.id} />}
        {selection.kind === 'incident' && primarySystem && (
          <SystemDependencies systemId={primarySystem} />
        )}
      </div>
    </section>
  );
}

/** Exported for the departments panel, which reuses the same action rendering. */
export { ActionButton };
