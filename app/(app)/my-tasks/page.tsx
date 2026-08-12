'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, Status, Priority } from '@/lib/store';
import { StatusSelector } from '@/components/shared/StatusSelector';
import { OwnerCell } from '@/components/shared/OwnerCell';
import { ChevronUp, ChevronDown, ChevronsUpDown, CheckCircle2, Circle, Trash2 } from 'lucide-react';

type StatusFilter = Status | 'all';
type DueFilter = 'all' | 'overdue' | 'this-week';
type PriorityFilter = Priority | 'all';
type SortKey = 'event' | 'task' | 'due' | 'status';
type SortDir = 'asc' | 'desc';

function SortIcon({ col, sortKey, sortDir }: { col: SortKey; sortKey: SortKey | null; sortDir: SortDir }) {
  if (sortKey !== col) return <ChevronsUpDown className="w-3 h-3 ml-1 opacity-20" />;
  return sortDir === 'asc'
    ? <ChevronUp className="w-3 h-3 ml-1 opacity-70" />
    : <ChevronDown className="w-3 h-3 ml-1 opacity-70" />;
}

export default function MyTasksPage() {
  const router = useRouter();
  const {
    tasks, smallEvents, bigEvents, groups,
    currentUserName, currentPersonId, updateTaskStatus, deleteTask,
    addEventTab, getVisibleEventIds,
  } = useApp();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dueFilter, setDueFilter] = useState<DueFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [showCompleted, setShowCompleted] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  const visibleEventIds = getVisibleEventIds();

  const getEventName = (eventId: string) =>
    smallEvents.find(e => e.id === eventId)?.name || bigEvents.find(e => e.id === eventId)?.name || eventId;

  const getEventType = (eventId: string): 'big' | 'small' =>
    smallEvents.find(e => e.id === eventId) ? 'small' : 'big';

  const getEventPriority = (eventId: string): Priority =>
    (smallEvents.find(e => e.id === eventId)?.priority || bigEvents.find(e => e.id === eventId)?.priority || 'Medium') as Priority;

  const parseDate = (dateStr: string | null): Date | null => {
    if (!dateStr) return null;
    const parts = dateStr.split('/');
    if (parts.length !== 3) return null;
    return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
  };

  const isOverdue = (dueDate: string | null, status: string) => {
    if (!dueDate || status === 'Done') return false;
    const date = parseDate(dueDate);
    return date ? date < new Date() : false;
  };

  const isThisWeek = (dateStr: string | null) => {
    if (!dateStr) return false;
    const date = parseDate(dateStr);
    if (!date) return false;
    const now = new Date();
    return date >= now && date <= new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === null || sortKey !== key) {
      setSortKey(key);
      setSortDir('asc');
    } else if (sortDir === 'asc') {
      setSortDir('desc');
    } else {
      setSortKey(null);
    }
  };

  // Groups the current user belongs to, matched on person id. Matching on
  // display name meant a renamed person silently dropped out of every group
  // they were in -- the client-side twin of the RLS bug fixed in
  // 20260716000009.
  const myGroupIds = useMemo(() =>
    groups.filter(g => g.memberIds.includes(currentPersonId)).map(g => g.id),
    [groups, currentPersonId]
  );

  const taskRows = useMemo(() => {
    let filtered = tasks.filter(t => {
      if (!t.eventId || !visibleEventIds.includes(t.eventId)) return false;
      // Include if directly assigned or assigned to a group I belong to.
      // owner_id is the identity check; the name comparison is a fallback for
      // rows the 20260705000002 backfill could not resolve (ambiguous names),
      // which still carry a name but no id.
      const isMyTask = t.ownerId ? t.ownerId === currentPersonId : t.owner === currentUserName;
      const isGroupTask = t.ownerGroupId !== null && myGroupIds.includes(t.ownerGroupId);
      if (!isMyTask && !isGroupTask) return false;
      if (!showCompleted && t.status === 'Done') return false;
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && getEventPriority(t.eventId) !== priorityFilter) return false;
      if (dueFilter === 'overdue' && !isOverdue(t.dueDate, t.status)) return false;
      if (dueFilter === 'this-week' && !isThisWeek(t.dueDate)) return false;
      return true;
    });

    if (sortKey !== null) {
      filtered = [...filtered].sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'event') cmp = getEventName(a.eventId ?? '').localeCompare(getEventName(b.eventId ?? ''));
        else if (sortKey === 'task') cmp = (a.task || '').localeCompare(b.task || '');
        else if (sortKey === 'status') cmp = a.status.localeCompare(b.status);
        else {
          const dateA = parseDate(a.dueDate), dateB = parseDate(b.dueDate);
          if (!dateA && !dateB) cmp = 0;
          else if (!dateA) cmp = 1;
          else if (!dateB) cmp = -1;
          else cmp = dateA.getTime() - dateB.getTime();
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }

    return filtered;
  }, [tasks, visibleEventIds, currentUserName, currentPersonId, myGroupIds, showCompleted, statusFilter, priorityFilter, dueFilter, sortKey, sortDir]);

  const handleEventClick = (eventId: string) => {
    const eventType = getEventType(eventId);
    addEventTab(eventId, getEventName(eventId), eventType);
    router.push(`/${eventType === 'big' ? 'big-events' : 'small-events'}/${eventId}`);
  };

  const handleToggleComplete = (taskId: string, currentStatus: Status) => {
    updateTaskStatus(taskId, currentStatus === 'Done' ? 'Not started' : 'Done');
  };

  const selectStyle = {
    height: 28, padding: '0 8px', border: '1px solid #e5e7eb',
    borderRadius: 6, fontSize: 12, color: '#374151', backgroundColor: '#ffffff', outline: 'none',
  } as const;

  const thStyle = {
    background: 'none', border: 'none', padding: 0, cursor: 'pointer',
    display: 'inline-flex', alignItems: 'center', fontSize: 11,
    fontWeight: 500, textTransform: 'uppercase' as const, letterSpacing: '0.05em', color: '#9ca3af',
  } as const;

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <div className="mb-6">
          <h1 className="page-title">My Tasks</h1>
          <p className="page-subtitle">Assigned to {currentUserName}</p>
        </div>

        <div className="flex flex-wrap items-end gap-3 mb-5">
          <div>
            <div className="section-label mb-1">Status</div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)} style={selectStyle}>
              <option value="all">All statuses</option>
              <option value="Not started">Not started</option>
              <option value="In progress">In progress</option>
              <option value="Done">Done</option>
              <option value="Blocked">Blocked</option>
            </select>
          </div>
          <div>
            <div className="section-label mb-1">Due</div>
            <select value={dueFilter} onChange={(e) => setDueFilter(e.target.value as DueFilter)} style={selectStyle}>
              <option value="all">All dates</option>
              <option value="overdue">Overdue</option>
              <option value="this-week">This week</option>
            </select>
          </div>
          <div>
            <div className="section-label mb-1">Priority</div>
            <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value as PriorityFilter)} style={selectStyle}>
              <option value="all">All priorities</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <label className="flex items-center gap-1.5 cursor-pointer mb-0.5">
            <input type="checkbox" checked={showCompleted} onChange={(e) => setShowCompleted(e.target.checked)} className="w-3.5 h-3.5 rounded" />
            <span style={{ fontSize: 12, color: '#374151' }}>Show completed</span>
          </label>
        </div>

        <div style={{ borderTop: '1px solid #f3f4f6' }}>
          <table className="w-full">
            <thead>
              <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                <th className="table-header px-3 py-2 w-8"></th>
                <th className="table-header text-left px-4 py-2">
                  <button style={thStyle} onClick={() => handleSort('event')}>
                    Event <SortIcon col="event" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header text-left px-4 py-2">
                  <button style={thStyle} onClick={() => handleSort('task')}>
                    Task <SortIcon col="task" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header text-left px-4 py-2">Assigned via</th>
                <th className="table-header text-left px-4 py-2">
                  <button style={thStyle} onClick={() => handleSort('due')}>
                    Due <SortIcon col="due" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header text-left px-4 py-2">
                  <button style={thStyle} onClick={() => handleSort('status')}>
                    Status <SortIcon col="status" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header px-3 py-2 w-16"></th>
              </tr>
            </thead>
            <tbody>
              {taskRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-16">
                    <p style={{ fontSize: 13, color: '#374151', fontWeight: 500 }}>All done</p>
                    <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 4 }}>No tasks assigned to you</p>
                  </td>
                </tr>
              ) : (
                taskRows.map((row) => (
                  <tr key={row.id} className="table-row group">
                    <td className="px-3 py-2">
                      <button
                        onClick={() => handleToggleComplete(row.id, row.status)}
                        title={row.status === 'Done' ? 'Mark incomplete' : 'Mark complete'}
                        className="flex items-center justify-center hover:opacity-70 transition-opacity"
                      >
                        {row.status === 'Done'
                          ? <CheckCircle2 className="w-4 h-4" style={{ color: '#22c55e' }} />
                          : <Circle className="w-4 h-4" style={{ color: '#d1d5db' }} />
                        }
                      </button>
                    </td>
                    <td className="px-4 py-2">
                      <button onClick={() => row.eventId && handleEventClick(row.eventId)} className="hover:underline text-left" style={{ fontSize: 13, color: '#3b82f6' }}>
                        {getEventName(row.eventId ?? '')}
                      </button>
                    </td>
                    <td className="table-cell px-4 py-2" style={{ textDecoration: row.status === 'Done' ? 'line-through' : 'none', color: row.status === 'Done' ? '#9ca3af' : undefined }}>
                      {row.task || 'Untitled task'}
                    </td>
                    <td className="px-4 py-2">
                      <OwnerCell owner={row.ownerGroup ? null : row.owner} ownerGroup={row.ownerGroup} />
                    </td>
                    <td className="px-4 py-2">
                      <span className={isOverdue(row.dueDate, row.status) ? 'overdue' : ''} style={{ fontSize: 13, color: '#374151' }}>
                        {row.dueDate || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      <StatusSelector status={row.status} onChange={(s) => updateTaskStatus(row.id, s)} />
                    </td>
                    <td className="px-3 py-2">
                      <button onClick={() => deleteTask(row.id)} title="Delete task" className="btn-icon opacity-0 group-hover:opacity-100 transition-opacity">
                        <Trash2 className="w-3.5 h-3.5" style={{ color: '#ef4444' }} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
