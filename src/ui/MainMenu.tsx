/**
 * Main menu: mode selection, difficulty, seed and the Custom City parameters.
 */
import { useState, type ReactElement } from 'react';
import { useGameStore } from '@/state/store';
import { Slider } from './shared';
import type { CustomCityOptions } from '@/simulation/state';
import type { DifficultyId, GameModeId } from '@/simulation/types';

const DEFAULT_CUSTOM: Required<CustomCityOptions> = {
  seed: 742019,
  infrastructureCondition: 68,
  startingBudget: 1250,
  unemployment: 12,
  inequality: 48,
  crimePressure: 30,
  publicTrust: 61,
  disasterFrequency: 1,
};

export function MainMenu(): ReactElement {
  const content = useGameStore((s) => s.content);
  const newGame = useGameStore((s) => s.newGame);
  const load = useGameStore((s) => s.load);
  const slots = useGameStore((s) => s.slots);
  const hasSim = useGameStore((s) => s.sim !== null);
  const returnToPlaying = useGameStore((s) => s.commit);

  const [mode, setMode] = useState<GameModeId>('endless');
  const [difficulty, setDifficulty] = useState<DifficultyId>('standard');
  const [seed, setSeed] = useState(content.meta.defaultSeed);
  const [custom, setCustom] = useState<Required<CustomCityOptions>>(DEFAULT_CUSTOM);

  const start = (): void => {
    newGame({
      mode,
      difficulty,
      seed: mode === 'custom' ? custom.seed : seed,
      custom: mode === 'custom' ? custom : undefined,
    });
  };

  return (
    <div className="menu">
      <div className="menu__inner">
        <div className="menu__brand">
          <h1 className="menu__title">City Hall</h1>
          <p className="menu__tagline">{content.meta.tagline}</p>
        </div>

        <div className="mode-grid">
          {content.gameModes.map((m) => (
            <button
              key={m.id}
              className="mode-card"
              aria-pressed={mode === m.id}
              onClick={() => setMode(m.id)}
            >
              <span className="mode-card__name">{m.name}</span>
              <span className="mode-card__desc">{m.description}</span>
            </button>
          ))}
        </div>

        <div className="menu__row">
          <div className="field">
            <label className="field__label" htmlFor="difficulty">
              Difficulty
            </label>
            <select
              id="difficulty"
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value as DifficultyId)}
            >
              {content.difficulties.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </div>

          {mode !== 'custom' && (
            <div className="field">
              <label className="field__label" htmlFor="seed">
                Simulation seed
              </label>
              <input
                id="seed"
                type="number"
                value={seed}
                min={0}
                onChange={(e) => setSeed(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
          )}

          <div className="field">
            <span className="field__label">&nbsp;</span>
            <button className="btn btn--primary" onClick={start}>
              Take office
            </button>
          </div>

          {hasSim && (
            <div className="field">
              <span className="field__label">&nbsp;</span>
              <button
                className="btn"
                onClick={() => {
                  useGameStore.setState({ screen: 'playing' });
                  returnToPlaying();
                }}
              >
                Resume current city
              </button>
            </div>
          )}
        </div>

        {mode === 'custom' && (
          <div className="custom-grid">
            <div className="field" style={{ gridColumn: '1 / -1' }}>
              <label className="field__label" htmlFor="custom-seed">
                Simulation seed
              </label>
              <input
                id="custom-seed"
                type="number"
                value={custom.seed}
                min={0}
                onChange={(e) =>
                  setCustom({ ...custom, seed: Math.max(0, Number(e.target.value) || 0) })
                }
              />
            </div>
            <Slider
              label="Infrastructure"
              value={custom.infrastructureCondition}
              min={20}
              max={95}
              onChange={(v) => setCustom({ ...custom, infrastructureCondition: v })}
            />
            <Slider
              label="Starting budget"
              value={custom.startingBudget}
              min={300}
              max={3000}
              step={50}
              format={(v) => `${v} MC`}
              onChange={(v) => setCustom({ ...custom, startingBudget: v })}
            />
            <Slider
              label="Unemployment"
              value={custom.unemployment}
              min={3}
              max={35}
              onChange={(v) => setCustom({ ...custom, unemployment: v })}
            />
            <Slider
              label="Inequality"
              value={custom.inequality}
              min={20}
              max={85}
              onChange={(v) => setCustom({ ...custom, inequality: v })}
            />
            <Slider
              label="Crime pressure"
              value={custom.crimePressure}
              min={10}
              max={80}
              onChange={(v) => setCustom({ ...custom, crimePressure: v })}
            />
            <Slider
              label="Public trust"
              value={custom.publicTrust}
              min={15}
              max={90}
              onChange={(v) => setCustom({ ...custom, publicTrust: v })}
            />
            <Slider
              label="Disaster frequency"
              value={Math.round(custom.disasterFrequency * 100)}
              min={40}
              max={250}
              step={10}
              format={(v) => `${v}%`}
              onChange={(v) => setCustom({ ...custom, disasterFrequency: v / 100 })}
            />
          </div>
        )}

        <div className="menu__row">
          {(['auto', '1', '2', '3'] as const).map((slot) => {
            const meta = slots[slot];
            if (!meta) return null;
            return (
              <button key={slot} className="btn" onClick={() => load(slot)}>
                Load {slot === 'auto' ? 'autosave' : `slot ${slot}`} — {meta.headline}
              </button>
            );
          })}
        </div>

        <p className="panel__note" style={{ marginTop: 8, maxWidth: 640 }}>
          You inherit a functioning but imperfect city: ageing infrastructure, a tight budget and a
          public that has seen promises before. Nothing here is scripted — incidents come from the
          condition of the city, the weather, and the decisions you have already made.
        </p>
      </div>
    </div>
  );
}
