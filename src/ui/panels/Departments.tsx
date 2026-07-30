/**
 * Departments panel.
 *
 * One card per system showing service quality, the capacity maths behind it,
 * dependencies, funding allocation and the standalone actions that department
 * can take. The budget projection sits at the top because most decisions here
 * are ultimately budget decisions.
 */
import type { ReactElement } from 'react';
import { projectDaily, projectWeek } from '@/simulation/economy';
import { departmentActions, crewCapacity, crewsInUse, type OfferedAction } from '@/simulation/actions';
import { districtRanking, systemCards, type SystemCard } from '@/simulation/selectors';
import { useGameStore, useSim } from '@/state/store';
import { BandLabel, Meter, Panel, Slider, Sparkline, formatMoney, formatSigned } from '../shared';
import { ActionButton } from '../ContextDock';

function BudgetSection(): ReactElement {
  const content = useGameStore((s) => s.content);
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);
  const daily = useSim((sim) => projectDaily(sim, content), null);
  const week = useSim((sim) => projectWeek(sim, content), []);
  const maintenance = useSim((sim) => sim.budget.maintenanceSpend, 6);
  const treasury = useSim((sim) => sim.world.treasury, 0);
  const ledger = useSim((sim) => sim.budget.ledger, []);

  if (!daily) return <div />;

  return (
    <section className="panel__section">
      <h3 className="panel__section-title">Budget</h3>
      <div className="dept-grid">
        <div className="dept-card">
          <div className="dept-card__head">
            <span className="dept-card__name">Daily flow</span>
            <span
              className="dept-card__score"
              style={{ color: daily.net >= 0 ? 'var(--good)' : 'var(--critical)' }}
            >
              {formatSigned(daily.net)}
            </span>
          </div>
          <div className="dept-metrics">
            {(
              [
                ['Revenue', daily.revenue],
                ['Operations', -daily.operating],
                ['Debt service', -daily.debtService],
                ['Policies', -daily.policies],
              ] as const
            ).map(([label, value]) => (
              <div className="dept-metric" key={label}>
                <span className="dept-metric__row">
                  <span className="dept-metric__label">{label}</span>
                  <span className="dept-metric__value">{formatSigned(value)}</span>
                </span>
              </div>
            ))}
          </div>
          <p className="panel__note">
            Committed work orders: {formatMoney(daily.workOrders)}. Treasury {formatMoney(treasury)}.
          </p>
          <Slider
            label="Maintenance"
            value={maintenance}
            min={0}
            max={40}
            step={1}
            format={(v) => `${v} MC/day`}
            onChange={(v) => dispatchCommand({ t: 'setMaintenanceSpend', value: v })}
          />
          <p className="panel__note">
            Preventive maintenance produces nothing visible today. It works the backlog down, which
            is what stops the next shock becoming a crisis.
          </p>
        </div>

        <div className="dept-card">
          <div className="dept-card__head">
            <span className="dept-card__name">Seven-day projection</span>
          </div>
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th>Day</th>
                  <th className="num">Net</th>
                  <th className="num">Closing</th>
                </tr>
              </thead>
              <tbody>
                {week.map((d) => (
                  <tr key={d.day}>
                    <td>+{d.day}</td>
                    <td className="num" style={{ color: d.net >= 0 ? 'var(--good)' : 'var(--critical)' }}>
                      {formatSigned(d.net)}
                    </td>
                    <td className="num" style={{ color: d.closing < 0 ? 'var(--critical)' : undefined }}>
                      {Math.round(d.closing)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ledger.length > 0 && (
            <p className="panel__note">
              Last closed day: {formatSigned(ledger[ledger.length - 1]!.net)} MC.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function DepartmentCard({ card }: { card: SystemCard }): ReactElement {
  const content = useGameStore((s) => s.content);
  const setAllocation = useGameStore((s) => s.setAllocation);
  const actions = useSim(
    (sim) => departmentActions(sim, content, card.id),
    [] as OfferedAction[],
  );
  const crews = useSim(
    (sim) => ({ capacity: crewCapacity(sim, card.id), used: crewsInUse(sim, card.id) }),
    { capacity: 0, used: 0 },
  );

  return (
    <div className="dept-card">
      <div className="dept-card__head">
        <span className="dept-card__name">{card.name}</span>
        <Sparkline values={card.trend} />
        <span className="dept-card__score">{Math.round(card.serviceQuality)}</span>
      </div>
      <Meter value={card.serviceQuality} label={`${card.name} service quality`} />
      <BandLabel value={card.serviceQuality} />

      <div className="dept-metrics">
        {(
          [
            ['Condition', card.condition, false],
            ['Staffing', card.staffing, false],
            ['Coverage', card.coverage, false],
            ['Reserve', card.reserve, false],
            ['Backlog', card.backlog, true],
            ['Redundancy', card.redundancy * 100, false],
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

      <div className="dept-metrics">
        <div className="dept-metric">
          <span className="dept-metric__row">
            <span className="dept-metric__label">Demand</span>
            <span className="dept-metric__value">{card.demand.toFixed(1)}</span>
          </span>
        </div>
        <div className="dept-metric">
          <span className="dept-metric__row">
            <span className="dept-metric__label">Effective capacity</span>
            <span className="dept-metric__value">{card.effectiveCapacity.toFixed(1)}</span>
          </span>
        </div>
        <div className="dept-metric">
          <span className="dept-metric__row">
            <span className="dept-metric__label">Load</span>
            <span
              className="dept-metric__value"
              style={{ color: card.load > 1 ? 'var(--critical)' : undefined }}
            >
              {(card.load * 100).toFixed(0)}%
            </span>
          </span>
        </div>
        <div className="dept-metric">
          <span className="dept-metric__row">
            <span className="dept-metric__label">Crews free</span>
            <span className="dept-metric__value">
              {Math.max(0, crews.capacity - crews.used)}/{crews.capacity}
            </span>
          </span>
        </div>
      </div>

      {(card.disruption > 0.01 || card.dependencyDisruption > 0.01) && (
        <p className="panel__note">
          {card.disruption > 0.01 && (
            <>Own incidents are cutting capacity by {Math.round(card.disruption * 100)}%. </>
          )}
          {card.dependencyDisruption > 0.01 && (
            <>
              A failing dependency is cutting a further {Math.round(card.dependencyDisruption * 100)}%.
            </>
          )}
        </p>
      )}

      {card.dependencies.length > 0 && (
        <p className="panel__note">
          Depends on {card.dependencies.map((d) => content.systemById[d]?.name).join(', ')}.
        </p>
      )}

      <Slider
        label="Funding"
        value={Math.round(card.allocation * 100)}
        min={60}
        max={140}
        step={5}
        format={(v) => `${v}%`}
        onChange={(v) => setAllocation(card.id, v / 100)}
      />

      {actions.length > 0 && (
        <div className="action-list">
          {actions.map((offered) => (
            <ActionButton key={offered.action.id} offered={offered} />
          ))}
        </div>
      )}
    </div>
  );
}

function FairnessSection(): ReactElement {
  const content = useGameStore((s) => s.content);
  const select = useGameStore((s) => s.select);
  const requestCamera = useGameStore((s) => s.requestCamera);
  const ranking = useSim((sim) => districtRanking(sim, content), []);

  return (
    <section className="panel__section">
      <h3 className="panel__section-title">District fairness (worst-served first)</h3>
      <div className="table-scroll">
        <table className="table">
          <thead>
            <tr>
              <th>District</th>
              <th className="num">Service</th>
              <th className="num">Trust</th>
              <th className="num">Crime</th>
              <th className="num">Grievance</th>
              <th className="num">Patrol</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {ranking.map((d) => (
              <tr key={d.id}>
                <td>{d.name}</td>
                <td className="num">{d.service}</td>
                <td className="num">{d.trust}</td>
                <td className="num">{d.crime}</td>
                <td className="num">{d.grievance}</td>
                <td className="num">{d.patrol}</td>
                <td>
                  <button
                    className="work-order__cancel"
                    onClick={() => {
                      select({ kind: 'district', id: d.id });
                      requestCamera({ kind: 'district', id: d.id });
                    }}
                  >
                    Inspect
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panel__note">
        A healthy citywide average can hide a neglected district. The gap between the best- and
        worst-served districts feeds directly into public trust and grievance.
      </p>
    </section>
  );
}

export function DepartmentsPanel(): ReactElement {
  const content = useGameStore((s) => s.content);
  const togglePanel = useGameStore((s) => s.togglePanel);
  const cards = useSim((sim) => systemCards(sim, content), [] as SystemCard[]);

  return (
    <Panel title="Departments & budget" onClose={() => togglePanel('departments')}>
      <BudgetSection />
      <FairnessSection />
      <section className="panel__section">
        <h3 className="panel__section-title">The eight systems</h3>
        <div className="dept-grid">
          {cards.map((card) => (
            <DepartmentCard key={card.id} card={card} />
          ))}
        </div>
      </section>
    </Panel>
  );
}
