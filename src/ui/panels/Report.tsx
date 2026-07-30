/**
 * Tenure report.
 *
 * Twelve independent metrics, a character summary drawn from the trade-offs the
 * player actually made, and the record of what it cost. Deliberately no single
 * score: the brief is explicit that success is multidimensional.
 */
import { useMemo, type ReactElement } from 'react';
import { METRIC_META } from '@/simulation/metrics';
import { METRIC_IDS } from '@/simulation/state';
import { useGameStore, useSim } from '@/state/store';
import { BandLabel, Meter, Panel, Sparkline, formatMoney } from '../shared';
import type { MetricId } from '@/simulation/types';

/**
 * Descriptive tags for the city the player built. These are observations, not
 * grades — "safe but authoritarian" is a legitimate outcome, not a failure.
 */
function characterTags(metrics: Record<MetricId, number>, extras: {
  debt: number;
  emergencyPowers: number;
  inequality: number;
}): string[] {
  const tags: string[] = [];
  const m = metrics;
  if (m.publicSafety > 62 && m.civilLiberties < 48) tags.push('Safe but authoritarian');
  if (m.publicSafety > 62 && m.civilLiberties >= 68) tags.push('Safe and free');
  if (m.economicVitality > 62 && extras.inequality > 55) tags.push('Prosperous but unequal');
  if (m.publicTrust > 62 && extras.debt > 700) tags.push('Popular but indebted');
  if (m.infrastructureReliability > 66 && m.environmentalQuality < 42) {
    tags.push('Efficient but environmentally damaged');
  }
  if (m.institutionalIntegrity > 68 && m.infrastructureReliability < 52) {
    tags.push('Transparent but slow');
  }
  if (m.resilience > 62 && m.financialStability < 48) tags.push('Resilient but expensive');
  if (extras.emergencyPowers === 0 && m.publicSafety > 52) {
    tags.push('Order kept without emergency powers');
  }
  if (m.inequality < 35) tags.push('Notably equal');
  if (m.publicHealth > 66 && m.publicSafety > 66 && m.civilLiberties > 66) {
    tags.push('A city people wanted to live in');
  }
  if (tags.length === 0) tags.push('A city still finding its balance');
  return tags;
}

export function ReportPanel({ asModal = false }: { asModal?: boolean }): ReactElement {
  const togglePanel = useGameStore((s) => s.togglePanel);
  const returnToMenu = useGameStore((s) => s.returnToMenu);
  const dispatchCommand = useGameStore((s) => s.dispatchCommand);
  const acknowledgeEnd = useGameStore((s) => s.acknowledgeEnd);

  const metrics = useSim((sim) => ({ ...sim.metrics }), null);
  const days = useSim((sim) => Math.floor(sim.tick / 1440), 0);
  const end = useSim((sim) => sim.end ?? null, null);
  const mode = useSim((sim) => sim.mode, 'endless' as const);
  const difficulty = useSim((sim) => sim.difficulty, 'standard' as const);
  const seed = useSim((sim) => sim.seed, 0);
  const world = useSim(
    (sim) => ({
      treasury: sim.world.treasury,
      debt: sim.world.debt,
      inequality: sim.world.inequality,
      population: sim.world.population,
    }),
    null,
  );
  const stats = useSim(
    (sim) => ({
      detected: sim.stats.incidentsDetected,
      resolved: sim.stats.incidentsResolved,
      prevented: sim.stats.incidentsPrevented,
      escalated: sim.stats.incidentsEscalated,
      cascades: sim.stats.cascadesTriggered,
      emergencyPowers: sim.stats.emergencyPowersUsed,
      totalSpend: sim.stats.totalSpend,
      emergencySpend: sim.stats.emergencySpend,
      maintenanceSpend: sim.stats.maintenanceSpend,
      peakDebt: sim.stats.peakDebt,
      daysInsolvent: sim.stats.daysInsolvent,
    }),
    null,
  );
  const history = useSim(
    (sim) => sim.stats.metricHistory.map((h) => ({ day: h.day, values: h.values })),
    [],
  );
  const lawRecord = useSim(
    (sim) => ({
      protestsHeld: sim.law.protestsHeld,
      protestsEscalated: sim.law.protestsEscalated,
      misconduct: sim.law.misconductSubstantiated,
      corruption: sim.law.corruptionSubstantiated,
      crimesReported: sim.law.crimesReported,
      crimesCleared: sim.law.crimesCleared,
    }),
    null,
  );

  const tags = useMemo(
    () =>
      metrics && world
        ? characterTags(metrics, {
            debt: world.debt,
            emergencyPowers: stats?.emergencyPowers ?? 0,
            inequality: world.inequality,
          })
        : [],
    [metrics, world, stats],
  );

  if (!metrics || !world || !stats) return <div />;

  const body = (
    <>
      <div className="headline">
        <h3 className="headline__title">
          {end ? end.headline : `Day ${days} in office`}
        </h3>
        <p className="headline__sub">
          {mode === 'term' ? 'Four-Year Term' : mode === 'crisis' ? 'Crisis Start' : mode === 'custom' ? 'Custom City' : 'Endless Mayor'}
          {' · '}
          {difficulty} difficulty · seed {seed} · population{' '}
          {world.population.toLocaleString('en-GB')}
        </p>
      </div>

      <section className="panel__section">
        <h3 className="panel__section-title">The city you leave behind</h3>
        <div className="character-list">
          {tags.map((t) => (
            <span className="character-tag" key={t}>
              {t}
            </span>
          ))}
        </div>
        <p className="panel__note" style={{ marginTop: 10 }}>
          There is no single score. These twelve dimensions are in tension with each other by design,
          and a city can be excellent on several while failing on others.
        </p>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">Twelve measures</h3>
        <div className="metric-grid">
          {METRIC_IDS.map((id) => {
            const meta = METRIC_META[id];
            const value = metrics[id];
            const series = history.slice(-40).map((h) => h.values[id]);
            return (
              <div className="metric-card" key={id}>
                <div className="metric-card__head">
                  <span className="metric-card__label">{meta.label}</span>
                  <span className="metric-card__value">{Math.round(value)}</span>
                </div>
                <Meter value={value} inverted={meta.inverted} showBands label={meta.label} />
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <BandLabel value={value} inverted={meta.inverted} />
                  {series.length > 1 && <Sparkline values={series} width={60} height={16} />}
                </div>
                <span className="metric-card__hint">{meta.hint}</span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="panel__section">
        <h3 className="panel__section-title">What it took</h3>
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
                <td>Prevented before they took hold</td>
                <td className="num">{stats.prevented}</td>
                <td>Escalations allowed</td>
                <td className="num">{stats.escalated}</td>
              </tr>
              <tr>
                <td>Total response spend</td>
                <td className="num">{formatMoney(stats.totalSpend)}</td>
                <td>Of which emergency</td>
                <td className="num">{formatMoney(stats.emergencySpend)}</td>
              </tr>
              <tr>
                <td>Maintenance funded</td>
                <td className="num">{formatMoney(stats.maintenanceSpend)}</td>
                <td>Emergency powers used</td>
                <td className="num">{stats.emergencyPowers}</td>
              </tr>
              <tr>
                <td>Peak debt</td>
                <td className="num">{formatMoney(stats.peakDebt)}</td>
                <td>Days insolvent</td>
                <td className="num">{stats.daysInsolvent}</td>
              </tr>
              <tr>
                <td>Closing treasury</td>
                <td className="num">{formatMoney(world.treasury)}</td>
                <td>Closing debt</td>
                <td className="num">{formatMoney(world.debt)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {lawRecord && (
        <section className="panel__section">
          <h3 className="panel__section-title">Law, order and accountability</h3>
          <div className="table-scroll">
            <table className="table">
              <tbody>
                <tr>
                  <td>Crimes reported / cleared</td>
                  <td className="num">
                    {lawRecord.crimesReported} / {lawRecord.crimesCleared}
                  </td>
                  <td>Assemblies held</td>
                  <td className="num">{lawRecord.protestsHeld}</td>
                </tr>
                <tr>
                  <td>Assemblies that turned disorderly</td>
                  <td className="num">{lawRecord.protestsEscalated}</td>
                  <td>Misconduct findings upheld</td>
                  <td className="num">{lawRecord.misconduct}</td>
                </tr>
                <tr>
                  <td>Corruption findings upheld</td>
                  <td className="num">{lawRecord.corruption}</td>
                  <td>Cascade chains started</td>
                  <td className="num">{stats.cascades}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="panel__note">
            {lawRecord.protestsHeld > 0
              ? `${lawRecord.protestsHeld - lawRecord.protestsEscalated} of ${lawRecord.protestsHeld} assemblies stayed peaceful.`
              : 'No assemblies were held during your tenure.'}
          </p>
        </section>
      )}

      {!end && (
        <section className="panel__section">
          <h3 className="panel__section-title">Stand down</h3>
          <p className="panel__note" style={{ marginBottom: 10 }}>
            You can retire at any time and keep this report as your record.
          </p>
          <button
            className="btn btn--danger"
            onClick={() => {
              dispatchCommand({ t: 'retire' });
            }}
          >
            Retire from office
          </button>
        </section>
      )}
    </>
  );

  if (asModal) {
    return (
      <div className="modal-scrim">
        <div className="modal" role="dialog" aria-modal="true" aria-label="Tenure report">
          <div className="panel__head">
            <h2 className="panel__title">Tenure report</h2>
            <button className="btn" onClick={acknowledgeEnd}>
              Keep looking at the city
            </button>
            <button className="btn btn--primary" onClick={returnToMenu}>
              Main menu
            </button>
          </div>
          <div className="panel__body">{body}</div>
        </div>
      </div>
    );
  }

  return (
    <Panel title="Tenure report" onClose={() => togglePanel('report')}>
      {body}
    </Panel>
  );
}
