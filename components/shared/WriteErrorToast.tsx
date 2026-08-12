'use client';

import { useEffect, useRef } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { useApp } from '@/lib/store';

/**
 * Tells the user when a write did not land.
 *
 * The store's optimistic edits used to treat an RLS refusal as a save, because
 * PostgREST answers a denied UPDATE with success and zero rows (BUG-017/018).
 * `settleWrite` now detects that and rolls the value back -- but a rollback on
 * its own is just as confusing as the silent loss: the value the user chose
 * flips back with no explanation. This is the other half of that fix.
 *
 * Deliberately separate from UndoToast rather than folded into it. UndoToast is
 * an *offer* with a five-second window and a draining bar; this is a *report*
 * that should stay put until acknowledged. Sharing one slot would also mean a
 * refused edit could evict the undo for the last edit that did work.
 */

const DURATION_MS = 8000;

export function WriteErrorToast() {
  const { writeError, dismissWriteError } = useApp();

  // Same ref dance as UndoToast: the store rebuilds its context value on every
  // render, so naming dismissWriteError as a dependency would restart this
  // timer on any unrelated store change -- including the refetch that a refused
  // write itself triggers, which would keep the toast alive indefinitely.
  const dismissRef = useRef(dismissWriteError);
  dismissRef.current = dismissWriteError;

  useEffect(() => {
    if (!writeError) return;
    const timer = setTimeout(() => dismissRef.current(), DURATION_MS);
    return () => clearTimeout(timer);
  }, [writeError]);

  if (!writeError) return null;

  return (
    <div
      className="fixed z-[101] flex items-start gap-3 rounded-lg px-4 py-3"
      style={{
        left: 20,
        bottom: 80, // clears UndoToast, which sits at bottom: 20
        maxWidth: 420,
        backgroundColor: '#7f1d1d',
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
      }}
      role="alert"
      aria-live="assertive"
    >
      <AlertTriangle className="w-4 h-4 shrink-0" style={{ color: '#fca5a5', marginTop: 1 }} />

      <span style={{ fontSize: 13, color: '#fef2f2', flex: 1, lineHeight: 1.4 }}>
        {writeError}
      </span>

      <button
        onClick={dismissWriteError}
        title="Dismiss"
        className="transition-opacity hover:opacity-80"
        style={{ color: '#fca5a5', lineHeight: 0, marginTop: 2 }}
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
