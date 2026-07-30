/**
 * Onboarding.
 *
 * Teaches the controls and how to read the city, with no story and no scripted
 * events — it points at the real interface and lets the simulation carry on
 * underneath. Skippable at any point and never shown again once completed.
 */
import { useState, type ReactElement } from 'react';
import { useGameStore } from '@/state/store';

interface Step {
  title: string;
  body: string;
  /** Rough placement on screen, as CSS. */
  position: React.CSSProperties;
}

const STEPS: Step[] = [
  {
    title: 'This is your city',
    body: 'Drag to orbit, scroll to zoom, and click any building to inspect it. Twenty-five buildings across five districts are all selectable. The city is already built — your job is to keep it running.',
    position: { top: '38%', left: '50%', transform: 'translate(-50%, -50%)' },
  },
  {
    title: 'Time is yours to control',
    body: 'Pause with Space, or run at 1×, 2× or 4×. Speed changes how fast time passes, never what happens. You can inspect anything while paused.',
    position: { top: '82px', left: '340px' },
  },
  {
    title: 'Five things to watch',
    body: 'Infrastructure, emergency pressure, trust, safety and finances. Each opens a detailed view. A healthy average can hide one neglected district, so check the fairness table too.',
    position: { top: '128px', left: '50%', transform: 'translateX(-50%)' },
  },
  {
    title: 'Incidents arrive here',
    body: 'The queue is sorted by severity and by how long you have before it escalates. An early warning is cheap to act on; the same problem two escalations later is not.',
    position: { top: '128px', right: '330px' },
  },
  {
    title: 'Overlays and departments',
    body: 'The rail on the left toggles map overlays, opens the departments and budget, the policy screen, the city log and your tenure report.',
    position: { top: '140px', left: '76px' },
  },
  {
    title: 'Every choice costs something',
    body: 'Select an incident and the dock shows what is known, what is suspected, and every response with its predicted trade-offs. There is no universally correct button — emergency powers work and cost you civil liberties; maintenance is invisible until the day it saves you.',
    position: { bottom: '26%', left: '50%', transform: 'translateX(-50%)' },
  },
];

export function Onboarding(): ReactElement | null {
  const prefs = useGameStore((s) => s.prefs);
  const setPrefs = useGameStore((s) => s.setPrefs);
  const [index, setIndex] = useState(0);

  if (prefs.onboarded) return null;
  const step = STEPS[index];
  if (!step) return null;

  const finish = (): void => setPrefs({ onboarded: true });

  return (
    <div className="tour" style={step.position} role="dialog" aria-label={`Tour step ${index + 1}`}>
      <div className="tour__step">
        Step {index + 1} of {STEPS.length}
      </div>
      <h3 className="tour__title">{step.title}</h3>
      <p className="tour__body">{step.body}</p>
      <div className="tour__actions">
        {index > 0 && (
          <button className="btn" onClick={() => setIndex(index - 1)}>
            Back
          </button>
        )}
        {index < STEPS.length - 1 ? (
          <button className="btn btn--primary" onClick={() => setIndex(index + 1)}>
            Next
          </button>
        ) : (
          <button className="btn btn--primary" onClick={finish}>
            Start governing
          </button>
        )}
        <button className="btn" onClick={finish} style={{ marginLeft: 'auto' }}>
          Skip
        </button>
      </div>
    </div>
  );
}
