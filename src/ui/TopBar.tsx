/**
 * Top bar: date, time, speed, treasury, reserve and weather.
 */
import type { ReactElement } from 'react';
import { formatClock, formatDate, simDate } from '@/simulation/clock';
import { WEATHER_ICON, WEATHER_LABEL } from '@/simulation/weather';
import { projectDaily } from '@/simulation/economy';
import { useGameStore, useSim } from '@/state/store';
import { formatMoney, formatSigned } from './shared';
import type { SimSpeed } from '@/simulation/types';

const SPEEDS: { value: SimSpeed; label: string; hint: string }[] = [
  { value: 0, label: '❚❚', hint: 'Pause' },
  { value: 1, label: '1×', hint: 'Normal speed' },
  { value: 2, label: '2×', hint: 'Double speed' },
  { value: 4, label: '4×', hint: 'Quadruple speed' },
];

export function TopBar(): ReactElement {
  const content = useGameStore((s) => s.content);
  const setSpeed = useGameStore((s) => s.setSpeed);
  const speed = useSim((sim) => sim.speed, 0 as SimSpeed);
  const tick = useSim((sim) => sim.tick, 0);
  const treasury = useSim((sim) => sim.world.treasury, 0);
  const reserve = useSim((sim) => sim.world.emergencyReserve, 0);
  const debt = useSim((sim) => sim.world.debt, 0);
  const weather = useSim((sim) => sim.weather.current, 'clear' as const);
  const forecast = useSim((sim) => sim.weather.forecast, 'clear' as const);
  const temperature = useSim((sim) => Math.round(sim.weather.temperature), 20);
  const netDaily = useSim((sim) => projectDaily(sim, content).net, 0);

  const date = simDate(tick, content.meta.simulationStart);

  return (
    <header className="topbar">
      <div className="topbar__brand">
        <span className="topbar__title">City Hall</span>
        <span className="topbar__tagline">Every decision leaves a mark</span>
      </div>

      <div className="topbar__clock">
        <span className="topbar__time" aria-label="Current time">
          {formatClock(date)}
        </span>
        <span className="topbar__date">
          {formatDate(date)} · Day {date.day}
        </span>
      </div>

      <div className="speed-group" role="group" aria-label="Simulation speed">
        {SPEEDS.map((s) => (
          <button
            key={s.value}
            className="speed-btn"
            aria-pressed={speed === s.value}
            aria-label={s.hint}
            title={`${s.hint}${s.value === 0 ? ' (Space)' : ''}`}
            onClick={() => setSpeed(s.value)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div className="topbar__stats">
        <div className="stat">
          <span className="stat__label">Treasury</span>
          <span className={`stat__value${treasury < 80 ? ' stat__value--negative' : ''}`}>
            {formatMoney(treasury)}
          </span>
        </div>
        <div className="stat">
          <span className="stat__label">Daily net</span>
          <span
            className={`stat__value ${netDaily >= 0 ? 'stat__value--positive' : 'stat__value--negative'}`}
          >
            {formatSigned(netDaily)}
          </span>
        </div>
        <div className="stat">
          <span className="stat__label">Reserve</span>
          <span className={`stat__value${reserve < 40 ? ' stat__value--negative' : ''}`}>
            {formatMoney(reserve)}
          </span>
        </div>
        <div className="stat">
          <span className="stat__label">Debt</span>
          <span className={`stat__value${debt > 600 ? ' stat__value--negative' : ''}`}>
            {formatMoney(debt)}
          </span>
        </div>

        <div className="weather-chip" title={`Forecast: ${WEATHER_LABEL[forecast]}`}>
          <span className="weather-chip__icon" aria-hidden="true">
            {WEATHER_ICON[weather]}
          </span>
          <span className="weather-chip__text">
            <span className="weather-chip__label">{WEATHER_LABEL[weather]}</span>
            <span className="weather-chip__sub">
              {temperature}°C · next {WEATHER_LABEL[forecast].toLowerCase()}
            </span>
          </span>
        </div>
      </div>
    </header>
  );
}
