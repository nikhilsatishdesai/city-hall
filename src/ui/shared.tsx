/**
 * Shared interface primitives.
 *
 * Every status cue pairs colour with a label, shape or pattern, so nothing in the
 * interface depends on hue alone.
 */
import { useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { BAND_LABEL, band, type Band } from '@/simulation/util';
import { useGameStore } from '@/state/store';

const BAND_COLOUR: Record<Band, string> = {
  failing: '#cf4433',
  poor: '#e2603f',
  strained: '#e6a13c',
  healthy: '#5fbf7f',
  excellent: '#3fa9a0',
};

export function bandColour(score: number): string {
  return BAND_COLOUR[band(score)];
}

export function bandLabel(score: number): string {
  return BAND_LABEL[band(score)];
}

/** A 0-100 meter with band colouring and an optional hatch pattern. */
export function Meter({
  value,
  inverted = false,
  showBands = false,
  label,
}: {
  value: number;
  /** True when a lower number is better. */
  inverted?: boolean;
  showBands?: boolean;
  label?: string;
}): ReactElement {
  const patterns = useGameStore((s) => s.prefs.colourBlindPatterns);
  const effective = inverted ? 100 - value : value;
  const colour = bandColour(effective);
  return (
    <div
      className={`meter${patterns ? ' meter--patterned' : ''}`}
      role="meter"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        className="meter__fill"
        style={{ width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: colour }}
      />
      {showBands && [20, 40, 60, 80].map((b) => <span key={b} className="meter__band" style={{ left: `${b}%` }} />)}
    </div>
  );
}

/** Inline band label, so the meter reading is never colour-only. */
export function BandLabel({ value, inverted = false }: { value: number; inverted?: boolean }): ReactElement {
  const effective = inverted ? 100 - value : value;
  return (
    <span className="band-label" style={{ color: bandColour(effective) }}>
      {bandLabel(effective)}
    </span>
  );
}

/** A tiny inline trend chart. */
export function Sparkline({
  values,
  width = 74,
  height = 20,
  colour,
}: {
  values: readonly number[];
  width?: number;
  height?: number;
  colour?: string;
}): ReactElement | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(6, max - min);
  const step = width / (values.length - 1);
  const points = values
    .map((v, i) => `${(i * step).toFixed(1)},${(height - ((v - min) / range) * height).toFixed(1)}`)
    .join(' ');
  const last = values[values.length - 1] ?? 0;
  const first = values[0] ?? 0;
  const stroke = colour ?? (last >= first ? '#5fbf7f' : '#e2603f');
  return (
    <svg
      className="sparkline"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      <polyline points={points} fill="none" stroke={stroke} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}

/** Severity pill with a shape cue as well as a colour. */
export function SeverityPill({ severity }: { severity: string }): ReactElement {
  return <span className={`severity-pill severity-pill--${severity}`}>{severity}</span>;
}

/** A modal panel with a focus trap and escape-to-close. */
export function Panel({
  title,
  onClose,
  children,
  actions,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  actions?: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Move focus into the panel so keyboard users land in the right place.
    const first = ref.current?.querySelector<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    first?.focus();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !ref.current) return;
      // Keep tab focus inside the panel while it is open.
      const focusable = Array.from(
        ref.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => el.offsetParent !== null);
      if (focusable.length === 0) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  return (
    <div className="panel-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="panel__head">
          <h2 className="panel__title">{title}</h2>
          {actions}
          <button className="icon-btn" onClick={onClose} aria-label={`Close ${title}`}>
            ✕
          </button>
        </div>
        <div className="panel__body">{children}</div>
      </div>
    </div>
  );
}

/** A centred modal, for confirmations and reports. */
export function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose?: () => void;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const first = ref.current?.querySelector<HTMLElement>('button, input, select');
    first?.focus();
  }, []);
  useEffect(() => {
    if (!onClose) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);
  return (
    <div className="modal-scrim">
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="panel__head">
          <h2 className="panel__title">{title}</h2>
          {onClose && (
            <button className="icon-btn" onClick={onClose} aria-label={`Close ${title}`}>
              ✕
            </button>
          )}
        </div>
        <div className="panel__body">{children}</div>
      </div>
    </div>
  );
}

/** A labelled slider that reports its value. */
export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}): ReactElement {
  const id = `slider-${label.replace(/\s+/g, '-').toLowerCase()}`;
  return (
    <div className="slider-row">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <output htmlFor={id}>{format ? format(value) : value}</output>
    </div>
  );
}

/** Money, formatted consistently as municipal credits. */
export function formatMoney(value: number): string {
  const rounded = Math.round(value);
  return `${rounded.toLocaleString('en-GB')} MC`;
}

export function formatSigned(value: number, decimals = 1): string {
  const v = Number(value.toFixed(decimals));
  return `${v >= 0 ? '+' : ''}${v}`;
}
