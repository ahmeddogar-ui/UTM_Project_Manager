'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus, ExternalLink, X, Link2, Search, Megaphone } from 'lucide-react';
import { IS_DEMO } from '@/lib/demo';

export type MarketingEntityType = 'big_event' | 'small_event' | 'project' | 'subproject';

interface LinkedRequest {
  id: string;
  requestNumber: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  createdAt: string;
  creatorName: string | null;
  categoryName: string | null;
  categoryColor: string | null;
  linkId?: string | null;
}

interface MarketingRequestsProps {
  entityType: MarketingEntityType;
  entityId: string;
  /** Hides the unlink control for people who may see but not curate. */
  canManage?: boolean;
}

// The marketing application's own five states. Colours are chosen to read as
// one family with the status pills elsewhere in this app rather than to match
// the other tool exactly — a person looking at this page is in THIS product.
const STATUS_STYLE: Record<string, { label: string; fg: string; bg: string }> = {
  QUEUE:             { label: 'In queue',   fg: '#6b7280', bg: '#f3f4f6' },
  IN_PROGRESS:       { label: 'In progress', fg: '#1d4ed8', bg: '#eff6ff' },
  AWAITING_APPROVAL: { label: 'Needs approval', fg: '#b45309', bg: '#fffbeb' },
  DONE:              { label: 'Done',       fg: '#15803d', bg: '#f0fdf4' },
  BLOCKED:           { label: 'Blocked',    fg: '#b91c1c', bg: '#fef2f2' },
};

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return `${d.getDate()} ${MONTH[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
}

/**
 * The marketing requests raised for one event or project.
 *
 * Reads through /api/entity-requests, which resolves the link rows in this
 * database against the request records in the marketing application's. Nothing
 * in this component knows that two databases are involved, and nothing in the
 * marketing codebase knows this component exists.
 *
 * "New request" records the intent and opens the marketing form in a new tab.
 * When you come back, the request is already listed — the match happens on the
 * next read. Nothing to remember, nothing to paste.
 */
export function MarketingRequests(props: MarketingRequestsProps) {
  // The demo has no marketing app behind it (lib/demo.ts).
  if (IS_DEMO) return null;
  return <MarketingRequestsPanel {...props} />;
}

function MarketingRequestsPanel({ entityType, entityId, canManage = false }: MarketingRequestsProps) {
  const [requests, setRequests] = useState<LinkedRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [candidates, setCandidates] = useState<LinkedRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/entity-requests?entityType=${entityType}&entityId=${encodeURIComponent(entityId)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) throw new Error(String(res.status));
      const body = await res.json();
      setRequests(body.requests ?? []);
      setError(null);
    } catch {
      setRequests([]);
      setError('Could not reach the marketing tool.');
    }
  }, [entityType, entityId]);

  useEffect(() => { void load(); }, [load]);

  // Nothing about a request is stored on this side -- only which request is
  // attached. Title, status, priority and due date are read live from the
  // marketing database on every fetch, so they can never be stale in the sense
  // of "we saved a copy and it drifted". What they can be is *old*, if nobody
  // fetches. Two things fetch:
  //
  //   focus  -- coming back from the other tab, which is both when a new
  //             request becomes matchable and when somebody has most likely
  //             just changed a status.
  //   poll   -- every 45s while the tab is actually visible, so a status moved
  //             by a designer appears here without anybody touching anything.
  //             Matches the app's own polling habit (lib/store.tsx) and costs
  //             one small query against a table of a few hundred rows.
  useEffect(() => {
    const onFocus = () => { void load(); };
    window.addEventListener('focus', onFocus);

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 45_000);

    return () => {
      window.removeEventListener('focus', onFocus);
      clearInterval(timer);
    };
  }, [load]);

  const startNewRequest = async () => {
    // Recorded before the tab opens: the window starts now, and a popup
    // blocker or a closed tab costs nothing but an unused context row.
    await fetch('/api/entity-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'intent', entityType, entityId }),
    }).catch(() => {});
    window.open('/marketing/requests/new', '_blank', 'noopener');
  };

  const runSearch = (q: string) => {
    setQuery(q);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(async () => {
      const res = await fetch(`/api/entity-requests?search=${encodeURIComponent(q)}`, { cache: 'no-store' });
      if (!res.ok) return;
      const body = await res.json();
      setCandidates(body.requests ?? []);
    }, 220);
  };

  const attach = async (requestId: string) => {
    setBusy(true);
    await fetch('/api/entity-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'attach', entityType, entityId, requestId }),
    }).catch(() => {});
    setBusy(false);
    setAttachOpen(false);
    setQuery('');
    setCandidates([]);
    void load();
  };

  const unlink = async (linkId: string) => {
    const previous = requests;
    setRequests(rs => (rs ?? []).filter(r => r.linkId !== linkId));
    const res = await fetch(`/api/entity-requests?linkId=${encodeURIComponent(linkId)}`, { method: 'DELETE' });
    if (!res.ok) setRequests(previous);
  };

  const alreadyLinked = useMemo(
    () => new Set((requests ?? []).map(r => r.id)),
    [requests],
  );

  return (
    <section className="mr-section">
      <header className="mr-head">
        <div className="mr-head-text">
          <h2 className="mr-title">Marketing</h2>
          {requests && requests.length > 0 && (
            <span className="mr-count">{requests.length}</span>
          )}
        </div>
        {/* One button. "Attach existing" used to sit beside it competing for
            the same attention, which misrepresents how often it is needed:
            requests raised from here attach themselves, so attaching by hand
            is only for the leftovers — one raised before this existed, one
            somebody else raised, one created outside the matching window. It
            now lives at the point of use instead. */}
        <div className="mr-actions">
          <button type="button" onClick={startNewRequest} className="mr-primary-btn">
            <Plus className="w-3.5 h-3.5" />
            New request
          </button>
        </div>
      </header>

      {attachOpen && (
        <div className="mr-attach">
          <div className="mr-search">
            <Search className="w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
            <input
              autoFocus
              value={query}
              onChange={e => runSearch(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { setAttachOpen(false); setQuery(''); } }}
              placeholder="Search your requests by title or number"
              className="mr-search-input"
            />
          </div>
          {candidates.length > 0 ? (
            <ul className="mr-candidates">
              {candidates.filter(c => !alreadyLinked.has(c.id)).map(c => (
                <li key={c.id}>
                  <button type="button" disabled={busy} onClick={() => attach(c.id)} className="mr-candidate">
                    <span className="mr-num">{c.requestNumber}</span>
                    <span className="mr-cand-title">{c.title}</span>
                    <StatusPill status={c.status} />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mr-hint">
              {query ? 'Nothing matches that.' : 'Type to find a request you raised or were assigned.'}
            </p>
          )}
        </div>
      )}

      {requests === null ? (
        <div className="mr-skeletons" aria-hidden>
          <div className="mr-skeleton" />
          <div className="mr-skeleton" />
        </div>
      ) : requests.length === 0 ? (
        <div className="mr-empty">
          <Megaphone className="w-4 h-4" style={{ color: '#d1d5db' }} />
          <div>
            <p className="mr-empty-title">No marketing requests yet</p>
            <p className="mr-empty-sub">
              {error ?? 'Raise one and it will attach itself to this page.'}
            </p>
            {!error && (
              <button type="button" onClick={() => setAttachOpen(o => !o)} className="mr-attach-link">
                <Link2 className="w-3 h-3" />
                Attach one that already exists
              </button>
            )}
          </div>
        </div>
      ) : (
        <ul className="mr-list">
          {requests.map(r => {
            const due = shortDate(r.dueDate);
            return (
              <li key={r.id} className="mr-row">
                <a href={`/marketing/requests/${r.id}`} target="_blank" rel="noreferrer" className="mr-row-link">
                  {r.categoryColor && (
                    <span className="mr-dot" style={{ backgroundColor: r.categoryColor }} title={r.categoryName ?? undefined} />
                  )}
                  <span className="mr-num">{r.requestNumber}</span>
                  <span className="mr-row-title">{r.title}</span>
                  <StatusPill status={r.status} />
                  {due && <span className="mr-due">{due}</span>}
                  <ExternalLink className="w-3.5 h-3.5 mr-open" />
                </a>
                {canManage && r.linkId && (
                  <button
                    type="button"
                    onClick={() => unlink(r.linkId!)}
                    className="mr-unlink"
                    title="Remove from this page"
                    aria-label={`Remove ${r.requestNumber} from this page`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setAttachOpen(o => !o)} className="mr-attach-link mr-attach-row">
              <Link2 className="w-3 h-3" />
              Attach an existing request
            </button>
          </li>
        </ul>
      )}
    </section>
  );
}

function StatusPill({ status }: { status: string }) {
  const s = STATUS_STYLE[status] ?? { label: status, fg: '#6b7280', bg: '#f3f4f6' };
  return (
    <span className="mr-pill" style={{ color: s.fg, backgroundColor: s.bg }}>
      {s.label}
    </span>
  );
}
