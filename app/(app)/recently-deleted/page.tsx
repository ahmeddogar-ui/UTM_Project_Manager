'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp, DeletedItem } from '@/lib/store';
import { RotateCcw, Trash2, Calendar, FolderOpen, CheckSquare, Layers } from 'lucide-react';

/**
 * Personal recycle bin.
 *
 * Scoped to what YOU deleted -- a shared org-wide list would show everyone the
 * names of entities they were never allowed to see, which is the one thing the
 * whole access model exists to prevent.
 *
 * The trade-off is real and worth knowing: if the person who deleted something
 * leaves or forgets, nobody else can restore it from here.
 */

const RETENTION_DAYS = 30;

const TYPE_META: Record<DeletedItem['entityType'], { label: string; icon: typeof Calendar }> = {
  big_event:   { label: 'Big Event',   icon: Calendar },
  small_event: { label: 'Small Event', icon: Calendar },
  project:     { label: 'Project',     icon: FolderOpen },
  subproject:  { label: 'Subproject',  icon: Layers },
  task:        { label: 'Task',        icon: CheckSquare },
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function daysLeft(iso: string): number {
  const elapsed = (Date.now() - new Date(iso).getTime()) / 86400000;
  return Math.max(0, Math.ceil(RETENTION_DAYS - elapsed));
}

export default function RecentlyDeletedPage() {
  const { getRecentlyDeleted, restoreDeletedBatch, purgeDeletedBatch } = useApp();

  const [items, setItems] = useState<DeletedItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<DeletedItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Read through a ref for the same reason as UndoToast: the store's context
  // value is rebuilt on every render, so depending on getRecentlyDeleted directly would
  // refetch the list on every unrelated store change.
  const fetchRef = useRef(getRecentlyDeleted);
  fetchRef.current = getRecentlyDeleted;

  const refresh = useCallback(async () => {
    setItems(await fetchRef.current());
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const handleRestore = async (item: DeletedItem) => {
    setBusy(item.batch);
    setError(null);
    const { error: restoreError } = await restoreDeletedBatch(item.batch);
    setBusy(null);
    if (restoreError) { setError(restoreError); return; }
    await refresh();
  };

  const handlePurge = async (item: DeletedItem) => {
    setBusy(item.batch);
    setError(null);
    const { error: purgeError } = await purgeDeletedBatch(item.batch);
    setBusy(null);
    setConfirmPurge(null);
    if (purgeError) { setError(purgeError); return; }
    await refresh();
  };

  return (
    <div className="p-8">
      <div className="max-w-4xl mx-auto">
        <div className="mb-6">
          <h1 className="page-title">Recently Deleted</h1>
          <p className="page-subtitle">
            Things you deleted. Permanently removed after {RETENTION_DAYS} days.
          </p>
        </div>

        {error && (
          <p style={{ fontSize: 12, color: '#b91c1c', marginBottom: 12 }}>{error}</p>
        )}

        {items === null ? (
          <p style={{ fontSize: 13, color: '#9ca3af' }}>Loading…</p>
        ) : items.length === 0 ? (
          <div className="text-center py-16" style={{ borderTop: '1px solid #f3f4f6' }}>
            <p style={{ fontSize: 13, color: '#9ca3af' }}>
              Nothing deleted in the last {RETENTION_DAYS} days.
            </p>
          </div>
        ) : (
          <div style={{ border: '1px solid #e5e7eb', borderRadius: 8, overflow: 'hidden' }}>
            {items.map((item, i) => {
              const meta = TYPE_META[item.entityType];
              const Icon = meta.icon;
              const left = daysLeft(item.deletedAt);
              return (
                <div
                  key={item.batch}
                  className="flex items-center gap-3 px-4 py-3"
                  style={{ borderTop: i === 0 ? 'none' : '1px solid #f3f4f6' }}
                >
                  <div
                    className="w-7 h-7 rounded-md flex items-center justify-center flex-shrink-0"
                    style={{ backgroundColor: '#f3f4f6' }}
                  >
                    <Icon className="w-3.5 h-3.5" style={{ color: '#6b7280' }} />
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span style={{ fontSize: 13, fontWeight: 500, color: '#111827' }} className="truncate">
                        {item.name}
                      </span>
                      <span
                        style={{
                          fontSize: 10, color: '#6b7280', backgroundColor: '#f3f4f6',
                          padding: '1px 6px', borderRadius: 4, whiteSpace: 'nowrap',
                        }}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <div style={{ fontSize: 11.5, color: '#9ca3af', marginTop: 1 }}>
                      {timeAgo(item.deletedAt)}
                      {item.childCount > 0 && ` · with ${item.childCount} item${item.childCount === 1 ? '' : 's'}`}
                      {` · ${left} day${left === 1 ? '' : 's'} left`}
                    </div>
                  </div>

                  <button
                    onClick={() => handleRestore(item)}
                    disabled={busy === item.batch}
                    className="flex items-center gap-1.5 btn-secondary disabled:opacity-40"
                    style={{ fontSize: 12 }}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </button>

                  <button
                    onClick={() => setConfirmPurge(item)}
                    disabled={busy === item.batch}
                    title="Delete permanently"
                    className="btn-icon disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" style={{ color: '#ef4444' }} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Purging is the one action with no undo anywhere, so it asks. */}
      {confirmPurge && (
        <>
          <div className="drawer-overlay" onClick={() => setConfirmPurge(null)} />
          <div
            className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white rounded-lg p-5 w-[340px]"
            style={{ border: '1px solid #e5e7eb', boxShadow: '0 8px 24px rgba(0,0,0,0.10)' }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, color: '#111827', marginBottom: 6 }}>
              Delete permanently
            </div>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 16 }}>
              &quot;{confirmPurge.name}&quot;
              {confirmPurge.childCount > 0 && ` and ${confirmPurge.childCount} item${confirmPurge.childCount === 1 ? '' : 's'} inside it`}
              {' '}will be gone for good. This cannot be undone.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirmPurge(null)} className="btn-secondary flex-1">Cancel</button>
              <button
                onClick={() => handlePurge(confirmPurge)}
                className="flex-1 rounded-md font-medium"
                style={{ fontSize: 13, padding: '6px 12px', backgroundColor: '#ef4444', color: '#ffffff' }}
              >
                Delete forever
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
