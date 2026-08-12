'use client';

import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * Confirmation for deleting an event or project from its detail page.
 *
 * Deletion used to be a hover-revealed trash icon on the list row -- one
 * misclick from destroying an event and everything under it, with no
 * confirmation and no way back. Moving it here makes it deliberate: you have to
 * open the thing you are deleting, and you are told what goes with it.
 *
 * The child count is the important part. "Delete Frosh Week" reads as one
 * object; it is actually the event plus every task on it, and people do not
 * picture that until it is gone.
 */

interface DeleteEntityDialogProps {
  entityLabel: string;
  entityName: string;
  /** Tasks (and subprojects) that will be deleted alongside it. */
  childCount: number;
  childLabel?: string;
  onCancel: () => void;
  onConfirm: () => Promise<{ error?: string } | void>;
}

export function DeleteEntityDialog({
  entityLabel, entityName, childCount, childLabel = 'task', onCancel, onConfirm,
}: DeleteEntityDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    const result = await onConfirm();
    setBusy(false);
    if (result && 'error' in result && result.error) {
      setError(result.error);
      return;
    }
    onCancel();
  };

  return (
    <>
      <div className="drawer-overlay" onClick={() => !busy && onCancel()} />
      <div
        className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white rounded-lg p-5 w-[380px]"
        style={{ border: '1px solid #e5e7eb', boxShadow: '0 8px 24px rgba(0,0,0,0.10)' }}
      >
        <div style={{ fontSize: 13, fontWeight: 600, color: '#111827', marginBottom: 6 }}>
          Delete {entityLabel}
        </div>
        <p style={{ fontSize: 13, color: '#6b7280', marginBottom: childCount > 0 ? 12 : 16 }}>
          Delete &quot;{entityName}&quot;?
        </p>

        {childCount > 0 && (
          <div
            className="flex gap-2"
            style={{
              backgroundColor: '#fffbeb', border: '1px solid #fde68a',
              borderRadius: 6, padding: '9px 11px', marginBottom: 14,
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#b45309', marginTop: 1 }} />
            <p style={{ fontSize: 12, color: '#92400e' }}>
              {childCount} {childLabel}{childCount === 1 ? '' : 's'} inside will be deleted too.
            </p>
          </div>
        )}

        <p style={{ fontSize: 11.5, color: '#9ca3af', marginBottom: 16 }}>
          You can restore it from Recently Deleted for 30 days.
        </p>

        {error && (
          <p style={{ fontSize: 12, color: '#b91c1c', marginBottom: 12 }}>{error}</p>
        )}

        <div className="flex gap-2">
          <button onClick={onCancel} disabled={busy} className="btn-secondary flex-1 disabled:opacity-40">
            Cancel
          </button>
          <button
            onClick={handleConfirm}
            disabled={busy}
            className="flex-1 rounded-md font-medium transition-colors disabled:opacity-40"
            style={{ fontSize: 13, padding: '6px 12px', backgroundColor: '#ef4444', color: '#ffffff' }}
          >
            {busy ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </div>
    </>
  );
}
