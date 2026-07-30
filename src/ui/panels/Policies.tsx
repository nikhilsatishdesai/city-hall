/**
 * Policy and law-and-order panel.
 *
 * Standing policies live here alongside the police service's own state, because
 * the two are inseparable: training and community relations are what make
 * enforcement safe, and both are policy choices.
 */
import type { ReactElement } from 'react';
import { POLICY_ACTION_IDS } from '@/data/content/action-content';
import { actionAvailability } from '@/simulation/actions';
import { useGameStore, useSim } from '@/state/store';
import { BandLabel, Meter, Panel, formatMoney } from '../shared';
import { ActionButton } from '../ContextDock';
import { predictAction } from '../predictions';

function LawOrderSection(): ReactElement {
  const law = useSim(
    (sim) => ({
      officers: sim.law.officers,
      detectives: sim.law.detectiveCapacity,
      community: sim.law.communityRelations,
      training: sim.law.training,
      fatigue: sim.law.fatigue,
      misconduct: sim.law.misconductRisk,
      organised: sim.law.organisedCrimeInfluence,
      cyber: sim.law.cyberReadiness,
      detention: (sim.law.detentionUsed / Math.max(1, sim.law.detentionCapacity)) * 100,
      publicOrder: sim.law.publicOrderPressure,
      reporting: sim.law.reportingRate,
      clearance: sim.law.clearanceRate,
      crimesReported: sim.law.crimesReported,
      crimesCleared: sim.law.crimesCleared,
      protestsHeld: sim.law.protestsHeld,
      protestsEscalated: sim.law.protestsEscalated,
      misconductSubstantiated: sim.law.misconductSubstantiated,
      corruptionSubstantiated: sim.law.corruptionSubstantiated,
      investigations: sim.law.investigations
        .filter((i) => !i.outcome)
        .map((i) => ({ id: i.id, label: i.label, progress: i.progress, independent: i.independent })),
      powers: sim.law.emergencyPowers.map((p) => ({
        id: p.id,
        label: p.label,
        districtId: p.districtId,
        expiresTick: p.expiresTick,
      })),
    }),
    null,
  );
  const tick = useSim((sim) => sim.tick, 0);
  const liberties = useSim((sim) => sim.world.civilLiberties, 0);
  const integrity = useSim((sim) => sim.world.institutionalIntegrity, 0);

  if (!law) return <div />;

  return (
    <section className="panel__section">
      <h3 className="panel__section-title">Police service</h3>
      <div className="dept-grid">
        <div className="dept-card">
          <div className="dept-card__head">
            <span className="dept-card__name">Capability</span>
          </div>
          <div className="dept-metrics">
            {(
              [
                ['Officers', law.officers, false],
                ['Detectives', law.detectives, false],
                ['Community relations', law.community, false],
                ['Training', law.training, false],
                ['Case clearance', law.clearance, false],
                ['Public reporting', law.reporting, false],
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
        </div>

        <div className="dept-card">
          <div className="dept-card__head">
            <span className="dept-card__name">Pressure and risk</span>
          </div>
          <div className="dept-metrics">
            {(
              [
                ['Officer fatigue', law.fatigue],
                ['Misconduct risk', law.misconduct],
                ['Organised crime', law.organised],
                ['Public-order pressure', law.publicOrder],
                ['Custody occupancy', law.detention],
                ['Cyber exposure', 100 - law.cyber],
              ] as const
            ).map(([label, value]) => (
              <div className="dept-metric" key={label}>
                <span className="dept-metric__row">
                  <span className="dept-metric__label">{label}</span>
                  <span className="dept-metric__value">{Math.round(value)}</span>
                </span>
                <Meter value={value} inverted label={label} />
              </div>
            ))}
          </div>
          <p className="panel__note">
            Fatigue and weak training are what turn intense deployment into misconduct. Training and
            body-worn evidence reduce that risk directly.
          </p>
        </div>

        <div className="dept-card">
          <div className="dept-card__head">
            <span className="dept-card__name">Rights and integrity</span>
          </div>
          <div className="dept-metrics">
            <div className="dept-metric">
              <span className="dept-metric__row">
                <span className="dept-metric__label">Civil liberties</span>
                <span className="dept-metric__value">{Math.round(liberties)}</span>
              </span>
              <Meter value={liberties} label="Civil liberties" />
              <BandLabel value={liberties} />
            </div>
            <div className="dept-metric">
              <span className="dept-metric__row">
                <span className="dept-metric__label">Institutional integrity</span>
                <span className="dept-metric__value">{Math.round(integrity)}</span>
              </span>
              <Meter value={integrity} label="Institutional integrity" />
              <BandLabel value={integrity} />
            </div>
          </div>
          <span className="dock__col-title">Emergency powers in force</span>
          {law.powers.length === 0 ? (
            <p className="panel__note">None. Liberties recover slowly while that stays true.</p>
          ) : (
            law.powers.map((p) => (
              <div className="work-order" key={`${p.id}-${p.districtId}`}>
                <span className="work-order__head">
                  <span className="work-order__name">{p.label}</span>
                  <span>
                    {p.districtId === 'citywide' ? 'citywide' : p.districtId.replace('_', ' ')} ·
                    {' '}
                    {Math.max(0, Math.round((p.expiresTick - tick) / 60))}h left
                  </span>
                </span>
              </div>
            ))
          )}
          <span className="dock__col-title">Open investigations</span>
          {law.investigations.length === 0 ? (
            <p className="panel__note">None open.</p>
          ) : (
            law.investigations.map((i) => (
              <div className="work-order" key={i.id}>
                <span className="work-order__head">
                  <span className="work-order__name">
                    {i.label}
                    {i.independent ? ' (independent)' : ''}
                  </span>
                  <span>{Math.round(i.progress)}%</span>
                </span>
                <Meter value={i.progress} label={`${i.label} progress`} />
              </div>
            ))
          )}
        </div>

        <div className="dept-card">
          <div className="dept-card__head">
            <span className="dept-card__name">Tenure record</span>
          </div>
          <div className="table-scroll">
            <table className="table">
              <tbody>
                <tr>
                  <td>Crimes reported</td>
                  <td className="num">{law.crimesReported}</td>
                </tr>
                <tr>
                  <td>Crimes cleared</td>
                  <td className="num">{law.crimesCleared}</td>
                </tr>
                <tr>
                  <td>Assemblies held</td>
                  <td className="num">{law.protestsHeld}</td>
                </tr>
                <tr>
                  <td>Assemblies that turned disorderly</td>
                  <td className="num">{law.protestsEscalated}</td>
                </tr>
                <tr>
                  <td>Misconduct findings upheld</td>
                  <td className="num">{law.misconductSubstantiated}</td>
                </tr>
                <tr>
                  <td>Corruption findings upheld</td>
                  <td className="num">{law.corruptionSubstantiated}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

export function PoliciesPanel(): ReactElement {
  const content = useGameStore((s) => s.content);
  const togglePanel = useGameStore((s) => s.togglePanel);
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);
  const active = useSim(
    (sim) => Object.keys(sim.policies),
    [] as string[],
  );
  const dailyPolicyCost = useSim(
    (sim) => Object.values(sim.policies).reduce((sum, p) => sum + p.dailyCost, 0),
    0,
  );
  const offered = useSim(
    (sim) =>
      POLICY_ACTION_IDS.map((id) => {
        const action = content.actionById[id];
        if (!action) return null;
        return { action, availability: actionAvailability(sim, content, action) };
      }).filter((x): x is NonNullable<typeof x> => x !== null),
    [] as { action: NonNullable<ReturnType<() => typeof content.actionById[string]>>; availability: { available: boolean; reason?: string } }[],
  );

  return (
    <Panel title="Policy & law and order" onClose={() => togglePanel('policies')}>
      <LawOrderSection />

      <section className="panel__section">
        <h3 className="panel__section-title">
          Standing policies ({active.length} active, {formatMoney(dailyPolicyCost)}/day)
        </h3>
        <p className="panel__note" style={{ marginBottom: 10 }}>
          Policies take time to enact and keep working while they are funded. Prevention is slow and
          compounding; enforcement is fast and does not remove causes.
        </p>
        <div className="dept-grid">
          {offered.map(({ action, availability }) => {
            const isActive = active.includes(action.id);
            const prediction = predictAction(action);
            return (
              <div className="dept-card" key={action.id}>
                <div className="dept-card__head">
                  <span className="dept-card__name">{action.name}</span>
                  {isActive && <span className="chip chip--system">Active</span>}
                </div>
                <p className="action__blurb">{action.content.blurb}</p>
                <div className="prediction">
                  {prediction.rows.map((row) => (
                    <span className="prediction__row" key={row.label}>
                      <span className="prediction__label">{row.label}:</span>
                      <span className={`prediction__value prediction__value--${row.tone}`}>
                        {row.value}
                      </span>
                    </span>
                  ))}
                  {prediction.notes.map((note) => (
                    <span className="prediction__note" key={note}>
                      {note}
                    </span>
                  ))}
                </div>
                {isActive ? (
                  <button
                    className="btn btn--danger"
                    onClick={() => dispatchCommand({ t: 'repealPolicy', policyId: action.id })}
                  >
                    Repeal
                  </button>
                ) : (
                  <button
                    className="btn btn--primary"
                    disabled={!availability.available}
                    title={availability.reason}
                    onClick={() => dispatchCommand({ t: 'enactPolicy', policyId: action.id })}
                  >
                    Enact — {formatMoney(action.cost)}
                  </button>
                )}
                {!isActive && !availability.available && availability.reason && (
                  <span className="action__reason">{availability.reason}</span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Accountability and investigation tools</h3>
        <div className="action-list">
          <AccountabilityActions />
        </div>
      </section>
    </Panel>
  );
}

/** Standalone accountability actions, available without an incident selected. */
function AccountabilityActions(): ReactElement {
  const content = useGameStore((s) => s.content);
  const offered = useSim(
    (sim) =>
      content.actions
        .filter(
          (a) =>
            a.content.standalone &&
            !a.content.policy &&
            (a.content.tags.includes('accountability') ||
              a.content.tags.includes('corruption') ||
              a.content.tags.includes('transparency') ||
              a.content.tags.includes('misconduct')),
        )
        .map((action) => ({ action, availability: actionAvailability(sim, content, action) })),
    [],
  );
  return (
    <>
      {offered.map((o) => (
        <ActionButton key={o.action.id} offered={o} />
      ))}
    </>
  );
}
