'use client';

import { useState, useMemo } from 'react';
import { Priority, Status, UserRole } from '@/lib/store';
import { StatusPill } from '@/components/shared/StatusPill';
import { PriorityTag } from '@/components/shared/PriorityTag';
import { AccessAvatars } from '@/components/shared/AccessAvatars';
import { ResourcesCell } from '@/components/shared/ResourcesCell';
import { MultiSelect } from '@/components/shared/MultiSelect';
import { ChevronUp, ChevronDown, ChevronsUpDown } from 'lucide-react';

export interface NormalizedEvent {
  id: string;
  name: string;
  priority: Priority;
  owners: string[];
  /** Groups that own the event, shown as avatars in the Owners column. */
  ownerGroups?: { id: string; name: string }[];
  status: Status;
  startDate: string | null;
  endDate: string | null;
  startTime: string | null;
  endTime: string | null;
  collaborators?: { people: string[]; groups: { id: string; name: string }[] };
}

type SortKey = 'name' | 'priority' | 'owner' | 'status' | 'start' | 'end';
type SortDir = 'asc' | 'desc';

const PRIORITY_ORDER: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };
const STATUS_ORDER: Record<string, number> = { 'In progress': 0, 'Not started': 1, 'Blocked': 2, 'Done': 3 };

const STATUS_OPTIONS = [
  { value: 'Not started', label: 'Not started' },
  { value: 'In progress', label: 'In progress' },
  { value: 'Done', label: 'Done' },
  { value: 'Blocked', label: 'Blocked' },
];

const PRIORITY_OPTIONS = [
  { value: 'High', label: 'High' },
  { value: 'Medium', label: 'Medium' },
  { value: 'Low', label: 'Low' },
];

const DUE_OPTIONS = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'this-week', label: 'This week' },
];

function parseDateNum(str: string | null): number {
  if (!str) return Infinity;
  const [y, m, d] = str.split('-');
  return new Date(parseInt(y), parseInt(m) - 1, parseInt(d)).getTime();
}

function parseDateObj(str: string | null): Date | null {
  if (!str) return null;
  const [y, m, d] = str.split('-');
  return new Date(parseInt(y), parseInt(m) - 1, parseInt(d));
}

function isOverdue(endDate: string | null, status: Status) {
  if (!endDate || status === 'Done') return false;
  const date = parseDateObj(endDate);
  return date ? date < new Date() : false;
}

function isThisWeek(endDate: string | null) {
  if (!endDate) return false;
  const date = parseDateObj(endDate);
  if (!date) return false;
  const now = new Date();
  return date >= now && date <= new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
}

function SortIcon({ col, sortKey, sortDir }: { col: SortKey; sortKey: SortKey | null; sortDir: SortDir }) {
  if (sortKey !== col) return <ChevronsUpDown className="w-3 h-3 ml-1 opacity-20" />;
  return sortDir === 'asc'
    ? <ChevronUp className="w-3 h-3 ml-1 opacity-70" />
    : <ChevronDown className="w-3 h-3 ml-1 opacity-70" />;
}

const thBtnStyle = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', fontSize: 11,
  fontWeight: 500, textTransform: 'uppercase' as const, letterSpacing: '0.05em', color: '#9ca3af',
} as const;

interface EventsTableProps {
  events: NormalizedEvent[];
  currentUserRole: UserRole;
  onRowClick: (event: NormalizedEvent) => void;
}

export function EventsTable({ events, currentUserRole, onRowClick }: EventsTableProps) {
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [ownerFilters, setOwnerFilters] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [priorityFilters, setPriorityFilters] = useState<string[]>([]);
  const [dueFilters, setDueFilters] = useState<string[]>([]);
  const [showCompleted, setShowCompleted] = useState(false);

  const handleSort = (key: SortKey) => {
    if (sortKey === null || sortKey !== key) {
      setSortKey(key); setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
    }
  };

  const ownerOptions = useMemo(() => {
    const names = new Set<string>();
    events.forEach(e => e.owners.forEach(o => names.add(o)));
    const sorted = Array.from(names).sort().map(n => ({ value: n, label: n }));
    return [...sorted, { value: '', label: 'Unassigned' }];
  }, [events]);

  const sortedEvents = useMemo(() => {
    let filtered = events.filter(e => {
      if (!showCompleted && e.status === 'Done') return false;
      if (ownerFilters.length > 0) {
        const match = ownerFilters.some(f => f === '' ? e.owners.length === 0 : e.owners.includes(f));
        if (!match) return false;
      }
      if (statusFilters.length > 0 && !statusFilters.includes(e.status)) return false;
      if (priorityFilters.length > 0 && !priorityFilters.includes(e.priority)) return false;
      if (dueFilters.length > 0) {
        const match = dueFilters.some(f =>
          f === 'overdue' ? isOverdue(e.endDate, e.status) : isThisWeek(e.endDate)
        );
        if (!match) return false;
      }
      return true;
    });

    if (sortKey === null) return filtered;
    return [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') cmp = (a.name || '').localeCompare(b.name || '');
      else if (sortKey === 'priority') cmp = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      else if (sortKey === 'owner') cmp = (a.owners[0] || '').localeCompare(b.owners[0] || '');
      else if (sortKey === 'status') cmp = (STATUS_ORDER[a.status] ?? 99) - (STATUS_ORDER[b.status] ?? 99);
      else if (sortKey === 'start') cmp = parseDateNum(a.startDate) - parseDateNum(b.startDate);
      else if (sortKey === 'end') cmp = parseDateNum(a.endDate) - parseDateNum(b.endDate);
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [events, showCompleted, ownerFilters, statusFilters, priorityFilters, dueFilters, sortKey, sortDir]);

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-5">
        <MultiSelect
          label="Owner"
          options={ownerOptions}
          selected={ownerFilters}
          onChange={setOwnerFilters}
          allLabel="All owners"
        />
        <MultiSelect
          label="Status"
          options={STATUS_OPTIONS}
          selected={statusFilters}
          onChange={setStatusFilters}
          allLabel="All statuses"
        />
        <MultiSelect
          label="Due"
          options={DUE_OPTIONS}
          selected={dueFilters}
          onChange={setDueFilters}
          allLabel="All dates"
        />
        <MultiSelect
          label="Priority"
          options={PRIORITY_OPTIONS}
          selected={priorityFilters}
          onChange={setPriorityFilters}
          allLabel="All priorities"
        />
        <label className="flex items-center gap-1.5 cursor-pointer mb-0.5">
          <input
            type="checkbox"
            checked={showCompleted}
            onChange={(e) => setShowCompleted(e.target.checked)}
            className="w-3.5 h-3.5 rounded"
          />
          <span style={{ fontSize: 12, color: '#374151' }}>Show completed</span>
        </label>
      </div>

      <div style={{ borderTop: '1px solid #f3f4f6' }}>
        <table className="w-full">
          <thead>
            <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
              <th className="table-header text-left px-4 py-2">
                <button style={thBtnStyle} onClick={() => handleSort('name')}>
                  Name <SortIcon col="name" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">
                <button style={thBtnStyle} onClick={() => handleSort('priority')}>
                  Priority <SortIcon col="priority" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">
                <button style={thBtnStyle} onClick={() => handleSort('owner')}>
                  Owner(s) <SortIcon col="owner" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">
                <button style={thBtnStyle} onClick={() => handleSort('status')}>
                  Status <SortIcon col="status" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">
                <button style={thBtnStyle} onClick={() => handleSort('start')}>
                  Start <SortIcon col="start" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">Start Time</th>
              <th className="table-header text-left px-4 py-2">
                <button style={thBtnStyle} onClick={() => handleSort('end')}>
                  End <SortIcon col="end" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">End Time</th>
              <th className="table-header text-left px-4 py-2">Resources</th>
              <th className="table-header text-left px-4 py-2" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#9ca3af' }}>Collaborators</th>
              <th className="table-header px-3 py-2 w-20"></th>
            </tr>
          </thead>
          <tbody>
            {sortedEvents.length === 0 ? (
              <tr>
                <td colSpan={12} className="text-center py-16" style={{ fontSize: 13, color: '#9ca3af' }}>
                  No events match your filters
                </td>
              </tr>
            ) : (
              sortedEvents.map((event) => (
                <tr key={event.id} onClick={() => onRowClick(event)} className="table-row cursor-pointer group">
                  <td className="table-cell px-4 py-2 font-medium">{event.name || 'Untitled Event'}</td>
                  <td className="px-4 py-2"><PriorityTag priority={event.priority} /></td>
                  <td className="px-4 py-2">
                    <AccessAvatars people={event.owners} groups={event.ownerGroups ?? []} max={5} />
                  </td>
                  <td className="px-4 py-2"><StatusPill status={event.status} /></td>
                  <td className="table-cell px-4 py-2">{event.startDate || '—'}</td>
                  <td className="table-cell px-4 py-2">{event.startTime || '—'}</td>
                  <td className="table-cell px-4 py-2">{event.endDate || '—'}</td>
                  <td className="table-cell px-4 py-2">{event.endTime || '—'}</td>
                  <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
                    <ResourcesCell eventId={event.id} />
                  </td>
                  <td className="px-4 py-2">
                    <AccessAvatars
                      people={event.collaborators?.people ?? []}
                      groups={event.collaborators?.groups ?? []}
                    />
                  </td>
                  <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1">
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
