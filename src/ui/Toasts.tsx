/**
 * Transient notifications.
 *
 * Announced politely to assistive technology, and always paired with the log so
 * nothing important exists only as a toast.
 */
import type { ReactElement } from 'react';
import { useGameStore } from '@/state/store';

export function Toasts(): ReactElement {
  const toasts = useGameStore((s) => s.toasts);
  const dismiss = useGameStore((s) => s.dismissToast);

  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div className={`toast toast--${t.tone}`} key={t.id}>
          <span style={{ flex: 1 }}>{t.text}</span>
          <button
            className="icon-btn"
            onClick={() => dismiss(t.id)}
            aria-label="Dismiss notification"
            style={{ minWidth: 24, minHeight: 24 }}
          >
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
