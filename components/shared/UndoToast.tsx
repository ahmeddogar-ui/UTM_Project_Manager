'use client';

import { useEffect, useRef, useState } from 'react';
import { X, RotateCcw } from 'lucide-react';
import { useApp, PendingUndo } from '@/lib/store';

/**
 * The undo affordance for destructive and easily-misfired actions.
 *
 * Rendered once in the app layout and driven entirely by `pendingUndos` in the
 * store, so any action anywhere can offer an undo without threading state
 * through the tree.
 *
 * ── Why this is a stack ─────────────────────────────────────────────────────
 *
 * It used to be a single slot: a second action replaced the first, and the
 * first became unundoable the moment you did anything else. That is precisely
 * backwards for the case where undo matters most -- changing several things
 * quickly, then realising one of them was wrong. The action you want back is
 * usually not the last one.
 *
 * Each toast now owns its own five-second countdown, so they expire in the
 * order they arrived rather than being reset by their neighbours. Newest sits
 * at the bottom, nearest the corner the eye is already on, and older ones ride
 * up above it. The store caps the column at MAX_PENDING_UNDOS.
 *
 * ── The one sharp edge, stated ──────────────────────────────────────────────
 *
 * Each undo restores the value its own action captured. Undoing out of order,
 * on the same field of the same row, therefore discards the newer change too:
 * set a status A→B→C, undo the A→B toast, and you get A, not B. That is the
 * honest meaning of "put it back how it was when I did this", and every revert
 * goes through the same write guard as a normal edit, so nothing fails
 * silently.
 */

const DURATION_MS = 5000;
const TICK_MS = 50;

export function UndoToast() {
  const { pendingUndos, dismissUndo } = useApp();

  if (pendingUndos.length === 0) return null;

  return (
    <div
      className="fixed z-[100] flex flex-col-reverse gap-2"
      style={{ left: 20, bottom: 20 }}
      role="status"
      aria-live="polite"
    >
      {/* Reversed visually: newest is rendered last and therefore sits at the
          bottom, so an arriving toast does not shove the others downward under
          a cursor that is already moving toward one. */}
      {pendingUndos.map(action => (
        <UndoRow key={action.id} action={action} onDismiss={dismissUndo} />
      ))}
    </div>
  );
}

function UndoRow({ action, onDismiss }: {
  action: PendingUndo;
  onDismiss: (id: string) => void;
}) {
  const [remaining, setRemaining] = useState(DURATION_MS);
  const [undoing, setUndoing] = useState(false);

  // onDismiss is read through a ref, and the effect depends on the action id
  // rather than on the callback.
  //
  // The store builds its context value as a plain object literal on every
  // render, so every function it exposes gets a fresh identity each time.
  // Naming `onDismiss` as a dependency would re-run this effect on ANY
  // unrelated store change -- the two-minute access poll, someone editing a
  // task -- tearing down the interval and restarting the countdown from five
  // seconds. The toast would outlive its window, sometimes far past it.
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => {
      const left = DURATION_MS - (Date.now() - started);
      if (left <= 0) {
        clearInterval(timer);
        dismissRef.current(action.id);
      } else {
        setRemaining(left);
      }
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [action.id]);

  const handleUndo = async () => {
    setUndoing(true);
    try {
      await action.undo();
    } finally {
      dismissRef.current(action.id);
    }
  };

  const pct = Math.max(0, (remaining / DURATION_MS) * 100);

  return (
    <div
      className="flex flex-col overflow-hidden rounded-lg"
      style={{
        minWidth: 300,
        backgroundColor: '#111827',
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
      }}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span style={{ fontSize: 13, color: '#f9fafb', flex: 1 }} className="truncate">
          {action.label}
        </span>

        <button
          onClick={handleUndo}
          disabled={undoing}
          className="flex items-center gap-1.5 rounded px-2 py-1 transition-opacity hover:opacity-80 disabled:opacity-50"
          style={{ fontSize: 12, fontWeight: 500, color: '#93c5fd' }}
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {undoing ? 'Undoing…' : 'Undo'}
        </button>

        <button
          onClick={() => onDismiss(action.id)}
          title="Dismiss"
          className="transition-opacity hover:opacity-80"
          style={{ color: '#9ca3af', lineHeight: 0 }}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Draining bar -- makes the window visible rather than leaving people to
          guess how long they have. */}
      <div style={{ height: 2, backgroundColor: '#374151' }}>
        <div
          style={{
            height: '100%',
            width: `${pct}%`,
            backgroundColor: '#60a5fa',
            transition: `width ${TICK_MS}ms linear`,
          }}
        />
      </div>
    </div>
  );
}
