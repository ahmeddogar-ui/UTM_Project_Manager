'use client';

import { useEffect, useRef, useState } from 'react';
import { X, RotateCcw } from 'lucide-react';
import { useApp } from '@/lib/store';

/**
 * The undo affordance for destructive and easily-misfired actions.
 *
 * Rendered once in the app layout and driven entirely by `pendingUndo` in the
 * store, so any action anywhere can offer an undo without threading state
 * through the tree.
 *
 * Five seconds, or dismissed with the x. A newer action replaces the current
 * one -- there is a single slot rather than a stack, because deletes have the
 * recently-deleted page as a longer-lived backstop and a pile of stacked toasts
 * obscures the content they are describing.
 */

const DURATION_MS = 5000;
const TICK_MS = 50;

export function UndoToast() {
  const { pendingUndo, dismissUndo } = useApp();
  const [remaining, setRemaining] = useState(DURATION_MS);
  const [undoing, setUndoing] = useState(false);

  // dismissUndo is read through a ref, and the effect depends on the action ID
  // rather than the action object.
  //
  // The store builds its context value as a plain object literal on every
  // render, so every function it exposes gets a fresh identity each time. Naming
  // `dismissUndo` or `pendingUndo` as a dependency would therefore re-run this
  // effect on ANY unrelated store change -- the two-minute access poll, someone
  // editing a task -- tearing down the interval and restarting the countdown
  // from five seconds. The toast would outlive its window, sometimes far past it.
  const dismissRef = useRef(dismissUndo);
  dismissRef.current = dismissUndo;

  const actionId = pendingUndo?.id ?? null;

  useEffect(() => {
    if (!actionId) return;
    setRemaining(DURATION_MS);
    setUndoing(false);

    const started = Date.now();
    const timer = setInterval(() => {
      const left = DURATION_MS - (Date.now() - started);
      if (left <= 0) {
        clearInterval(timer);
        dismissRef.current();
      } else {
        setRemaining(left);
      }
    }, TICK_MS);

    return () => clearInterval(timer);
  }, [actionId]);

  if (!pendingUndo) return null;

  const handleUndo = async () => {
    setUndoing(true);
    try {
      await pendingUndo.undo();
    } finally {
      dismissUndo();
    }
  };

  const pct = Math.max(0, (remaining / DURATION_MS) * 100);

  return (
    <div
      className="fixed z-[100] flex flex-col overflow-hidden rounded-lg"
      style={{
        left: 20,
        bottom: 20,
        minWidth: 300,
        backgroundColor: '#111827',
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
      }}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <span style={{ fontSize: 13, color: '#f9fafb', flex: 1 }} className="truncate">
          {pendingUndo.label}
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
          onClick={dismissUndo}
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
