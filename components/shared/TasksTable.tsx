'use client';

import { useState, useMemo, useRef, useEffect } from 'react';
import { Status, Priority, Person, Group } from '@/lib/store';
import { StatusSelector } from './StatusSelector';
import { Avatar, GroupAvatar } from './Avatar';
import { useApp } from '@/lib/store';
import { PriorityTag } from './PriorityTag';
import { CompletedToggle } from './CompletedToggle';
import { MultiSelect, SelectOption } from './MultiSelect';
import { OwnerPicker } from './OwnerPicker';
import { CheckCircle2, Circle, Trash2, ChevronUp, ChevronDown, ChevronsUpDown } from 'lucide-react';

export interface NormalizedTask {
  id: string;
  name: string;
  owners: string[];
  ownerGroup?: string | null;
  dueDate: string | null;  // ISO YYYY-MM-DD
  status: Status;
  priority?: Priority;
  eventId?: string;
  eventName?: string;
}

/** Convert DD/MM/YYYY → ISO YYYY-MM-DD. Passes through ISO dates unchanged. */
export function ddmmyyyyToISO(str: string | null): string | null {
  if (!str) return null;
  if (!str.includes('/')) return str;
  const [d, m, y] = str.split('/');
  return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

function parseISO(dateStr: string | null): Date | null {
  if (!dateStr) return null;
  const d = new Date(dateStr + 'T00:00:00');
  return isNaN(d.getTime()) ? null : d;
}

function isOverdue(task: NormalizedTask): boolean {
  if (!task.dueDate || task.status === 'Done') return false;
  const date = parseISO(task.dueDate);
  const today = new Date(new Date().toDateString());
  return date ? date < today : false;
}

function isThisWeek(task: NormalizedTask): boolean {
  if (!task.dueDate) return false;
  const date = parseISO(task.dueDate);
  if (!date) return false;
  const today = new Date(new Date().toDateString());
  return date >= today && date <= new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000);
}

type SortKey = 'name' | 'owner' | 'due' | 'status' | 'priority' | 'event';
type SortDir = 'asc' | 'desc';
type EditField = 'name' | 'owner' | 'due' | 'priority';
type CellId = { taskId: string; field: EditField };

const PRIORITY_ORDER: Record<Priority, number> = { High: 0, Medium: 1, Low: 2 };

const STATUS_OPTIONS: SelectOption[] = [
  { value: 'Not started', label: 'Not started' },
  { value: 'In progress', label: 'In progress' },
  { value: 'Done', label: 'Done' },
  { value: 'Blocked', label: 'Blocked' },
];

const DUE_OPTIONS: SelectOption[] = [
  { value: 'overdue', label: 'Overdue' },
  { value: 'this-week', label: 'This week' },
];

const PRIORITY_OPTIONS: SelectOption[] = [
  { value: 'High', label: 'High' },
  { value: 'Medium', label: 'Medium' },
  { value: 'Low', label: 'Low' },
];

function SortIcon({ col, sortKey, sortDir }: { col: SortKey; sortKey: SortKey | null; sortDir: SortDir }) {
  if (sortKey !== col) return <ChevronsUpDown className="w-3 h-3 ml-1 opacity-20" />;
  return sortDir === 'asc'
    ? <ChevronUp className="w-3 h-3 ml-1 opacity-70" />
    : <ChevronDown className="w-3 h-3 ml-1 opacity-70" />;
}

const thStyle = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', fontSize: 11,
  fontWeight: 500, textTransform: 'uppercase' as const, letterSpacing: '0.05em', color: '#9ca3af',
} as const;

// Inline owner picker dropdown — renders as absolutely-positioned overlay
function InlineOwnerPicker({
  task, people, groups, ownerMode, onOwnerChange, onClose,
}: {
  task: NormalizedTask;
  people: Person[];
  groups: Group[];
  ownerMode: 'single-or-group' | 'multi';
  onOwnerChange: (task: NormalizedTask, owners: string[], ownerGroup: string | null, ownerIds: string[], ownerGroupId: string | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // OwnerPicker calls both onSelectOwner AND onSelectGroup on every click
  // (e.g. person click: onSelectOwner(name) then onSelectGroup(null)).
  // This ref prevents the second call from firing a duplicate onOwnerChange.
  const firedRef = useRef(false);

  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, [onClose]);

  if (ownerMode === 'multi') {
    return (
      <div
        ref={ref}
        className="absolute z-50 bg-white border rounded-md shadow-lg py-1"
        style={{ borderColor: '#e5e7eb', top: '100%', left: 0, minWidth: 180 }}
      >
        {people.length === 0 && (
          <p className="px-3 py-2" style={{ fontSize: 12, color: '#9ca3af' }}>No people yet</p>
        )}
        {people.map(p => {
          const isSelected = task.owners.includes(p.name);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => {
                const newOwners = isSelected
                  ? task.owners.filter(o => o !== p.name)
                  : [...task.owners, p.name];
                const newOwnerIds = isSelected
                  ? newOwners.map(name => people.find(pp => pp.name === name)?.id ?? '')
                  : [...newOwners.slice(0, -1).map(name => people.find(pp => pp.name === name)?.id ?? ''), p.id];
                onOwnerChange(task, newOwners, null, newOwnerIds, null);
              }}
              className="w-full text-left px-3 py-1.5 hover:bg-gray-50 flex items-center gap-2"
            >
              <div
                className="w-3.5 h-3.5 rounded flex items-center justify-center flex-shrink-0"
                style={{
                  border: isSelected ? '1px solid #111827' : '1px solid #d1d5db',
                  backgroundColor: isSelected ? '#111827' : 'transparent',
                }}
              >
                {isSelected && (
                  <svg className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                )}
              </div>
              <span style={{ fontSize: 13, color: '#111827' }}>{p.name}</span>
            </button>
          );
        })}
      </div>
    );
  }

  // single-or-group mode: reuse OwnerPicker, close after any selection
  return (
    <div
      ref={ref}
      className="absolute z-50 bg-white rounded-md shadow-lg"
      style={{ top: '100%', left: 0, minWidth: 200, border: '1px solid #e5e7eb' }}
    >
      <OwnerPicker
        owner={task.owners[0] ?? null}
        ownerGroup={task.ownerGroup ?? null}
        onSelectOwner={(owner, ownerId) => {
          if (firedRef.current) return;
          firedRef.current = true;
          setTimeout(() => { firedRef.current = false; }, 0);
          onOwnerChange(task, owner ? [owner] : [], null, ownerId ? [ownerId] : [], null);
          onClose();
        }}
        onSelectGroup={(group, groupId) => {
          if (firedRef.current) return;
          firedRef.current = true;
          setTimeout(() => { firedRef.current = false; }, 0);
          onOwnerChange(task, [], group, [], groupId);
          onClose();
        }}
        people={people}
        groups={groups}
      />
    </div>
  );
}

export interface TasksTableProps {
  tasks: NormalizedTask[];
  people: Person[];
  groups?: Group[];
  ownerMode?: 'single-or-group' | 'multi';
  eventOptions?: SelectOption[];
  onToggleComplete: (task: NormalizedTask) => void;
  onStatusChange: (task: NormalizedTask, status: Status) => void;
  onDelete: (task: NormalizedTask) => void;
  // Inline edit callbacks — if omitted the column is read-only
  onNameChange?: (task: NormalizedTask, name: string) => void;
  onOwnerChange?: (task: NormalizedTask, owners: string[], ownerGroup: string | null, ownerIds: string[], ownerGroupId: string | null) => void;
  onDueDateChange?: (task: NormalizedTask, dueDate: string | null) => void;
  onPriorityChange?: (task: NormalizedTask, priority: Priority) => void;
  onEventClick?: (task: NormalizedTask) => void;
  showEventColumn?: boolean;
  showPriorityColumn?: boolean;
  showPriorityFilter?: boolean;
  /** Initial state of the "Show completed" toggle. Detail pages (event/project/
   *  subproject) pass true so a lead reviewing that entity sees finished tasks
   *  struck through rather than gone; the aggregate worklists (All Tasks, My
   *  Work) leave it false so day-to-day lists aren't cluttered with done work. */
  defaultShowCompleted?: boolean;
}

export function TasksTable({
  tasks,
  people,
  groups = [],
  ownerMode = 'single-or-group',
  eventOptions,
  onToggleComplete,
  onStatusChange,
  onDelete,
  onNameChange,
  onOwnerChange,
  onDueDateChange,
  onPriorityChange,
  onEventClick,
  showEventColumn = false,
  showPriorityColumn = false,
  showPriorityFilter = false,
  defaultShowCompleted = false,
}: TasksTableProps) {
  // Filter/sort state
  const [ownerFilters, setOwnerFilters] = useState<string[]>([]);
  const [statusFilters, setStatusFilters] = useState<string[]>([]);
  const [dueFilters, setDueFilters] = useState<string[]>([]);
  const [priorityFilters, setPriorityFilters] = useState<string[]>([]);
  const [eventFilters, setEventFilters] = useState<string[]>([]);
  const [showCompleted, setShowCompleted] = useState(defaultShowCompleted);
  const { canDeleteTask } = useApp();
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Inline editing state
  const [editingCell, setEditingCell] = useState<CellId | null>(null);
  const [editNameValue, setEditNameValue] = useState('');
  const [savingCell, setSavingCell] = useState<CellId | null>(null);
  const [errorCell, setErrorCell] = useState<CellId | null>(null);

  // Keep a ref so timeout callbacks can read the latest tasks after re-render
  const tasksRef = useRef(tasks);
  useEffect(() => { tasksRef.current = tasks; }, [tasks]);

  const isSaving = (taskId: string, field: EditField) =>
    savingCell?.taskId === taskId && savingCell.field === field;
  const hasError = (taskId: string, field: EditField) =>
    errorCell?.taskId === taskId && errorCell.field === field;

  // Fire a save, show loading state, then check if the store rolled back (error)
  function triggerSave(
    taskId: string,
    field: EditField,
    doSave: () => void,
    checkValue: (t: NormalizedTask) => unknown,
    expectedValue: unknown,
  ) {
    doSave();
    setSavingCell({ taskId, field });
    setTimeout(() => {
      setSavingCell(prev => prev?.taskId === taskId && prev.field === field ? null : prev);
      const current = tasksRef.current.find(t => t.id === taskId);
      if (current && checkValue(current) !== expectedValue) {
        // Store rolled back — optimistic update failed
        setErrorCell({ taskId, field });
        setTimeout(
          () => setErrorCell(prev => prev?.taskId === taskId && prev.field === field ? null : prev),
          2000,
        );
      }
    }, 1500);
  }

  function saveNameEdit(task: NormalizedTask) {
    const trimmed = editNameValue.trim();
    setEditingCell(null);
    if (!onNameChange || !trimmed || trimmed === task.name) return;
    triggerSave(task.id, 'name', () => onNameChange(task, trimmed), t => t.name, trimmed);
  }

  const handleSort = (key: SortKey) => {
    if (sortKey === null || sortKey !== key) { setSortKey(key); setSortDir('asc'); }
    else if (sortDir === 'asc') setSortDir('desc');
    else setSortKey(null);
  };

  const ownerOptions = useMemo(() => [
    ...people.map(p => ({ value: p.name, label: p.name })),
    { value: '', label: 'Unassigned' },
  ], [people]);

  const filtered = useMemo(() => {
    let result = tasks.filter(task => {
      // A Done task is struck through wherever it shows; whether it shows at all
      // is the "Show completed" toggle. Detail pages default that toggle on (a
      // lead sees the task was done, not a gap); the worklists default it off.
      if (!showCompleted && task.status === 'Done') return false;
      if (ownerFilters.length > 0) {
        const isUnassigned = task.owners.length === 0 && !task.ownerGroup;
        const match = ownerFilters.some(f =>
          f === '' ? isUnassigned : task.owners.includes(f) || task.ownerGroup === f
        );
        if (!match) return false;
      }
      if (statusFilters.length > 0 && !statusFilters.includes(task.status)) return false;
      if (showPriorityFilter && priorityFilters.length > 0 && task.priority && !priorityFilters.includes(task.priority)) return false;
      if (eventOptions && eventFilters.length > 0 && task.eventId && !eventFilters.includes(task.eventId)) return false;
      if (dueFilters.length > 0) {
        const match = dueFilters.some(f => f === 'overdue' ? isOverdue(task) : isThisWeek(task));
        if (!match) return false;
      }
      return true;
    });

    if (sortKey !== null) {
      result = [...result].sort((a, b) => {
        let cmp = 0;
        if (sortKey === 'name') cmp = (a.name || '').localeCompare(b.name || '');
        else if (sortKey === 'owner') cmp = (a.owners[0] || a.ownerGroup || '').localeCompare(b.owners[0] || b.ownerGroup || '');
        else if (sortKey === 'status') cmp = a.status.localeCompare(b.status);
        else if (sortKey === 'priority') cmp = (PRIORITY_ORDER[a.priority ?? 'Medium'] ?? 1) - (PRIORITY_ORDER[b.priority ?? 'Medium'] ?? 1);
        else if (sortKey === 'event') cmp = (a.eventName || '').localeCompare(b.eventName || '');
        else {
          const da = parseISO(a.dueDate), db = parseISO(b.dueDate);
          if (!da && !db) cmp = 0;
          else if (!da) cmp = 1;
          else if (!db) cmp = -1;
          else cmp = da.getTime() - db.getTime();
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }

    return result;
  }, [tasks, showCompleted, ownerFilters, statusFilters, priorityFilters, eventFilters, dueFilters, sortKey, sortDir, showPriorityFilter, eventOptions]);

  const colCount = 1 + (showEventColumn ? 1 : 0) + 1 + 1 + 1 + 1 + (showPriorityColumn ? 1 : 0) + 1;

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <MultiSelect label="Owner" options={ownerOptions} selected={ownerFilters} onChange={setOwnerFilters} allLabel="All owners" />
        <MultiSelect label="Status" options={STATUS_OPTIONS} selected={statusFilters} onChange={setStatusFilters} allLabel="All statuses" />
        <MultiSelect label="Due" options={DUE_OPTIONS} selected={dueFilters} onChange={setDueFilters} allLabel="All dates" />
        {showPriorityFilter && (
          <MultiSelect label="Priority" options={PRIORITY_OPTIONS} selected={priorityFilters} onChange={setPriorityFilters} allLabel="All priorities" />
        )}
        {eventOptions && (
          <MultiSelect label="Event / Project" options={eventOptions} selected={eventFilters} onChange={setEventFilters} allLabel="All events/projects" />
        )}
        <CompletedToggle checked={showCompleted} onChange={setShowCompleted} />
      </div>

      <div style={{ borderTop: '1px solid #f3f4f6' }}>
        <table className="w-full">
          <thead>
            <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
              <th className="table-header px-3 py-2 w-8"></th>
              {showEventColumn && (
                <th className="table-header text-left px-4 py-2">
                  <button style={thStyle} onClick={() => handleSort('event')}>
                    Event / Project <SortIcon col="event" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
              )}
              <th className="table-header text-left px-4 py-2">
                <button style={thStyle} onClick={() => handleSort('name')}>
                  Task <SortIcon col="name" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
              <th className="table-header text-left px-4 py-2">
                <button style={thStyle} onClick={() => handleSort('owner')}>
                  Owner <SortIcon col="owner" sortKey={sortKey} sortDir={sortDir} />
                </button>
              </th>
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
              {showPriorityColumn && (
                <th className="table-header text-left px-4 py-2">
                  <button style={thStyle} onClick={() => handleSort('priority')}>
                    Priority <SortIcon col="priority" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
              )}
              <th className="table-header px-3 py-2 w-10"></th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="text-center py-10" style={{ fontSize: 13, color: '#9ca3af' }}>
                  {tasks.length === 0 ? 'No tasks yet — add your first one' : 'No tasks match your filters'}
                </td>
              </tr>
            ) : (
              filtered.map((task) => {
                const editing = editingCell?.taskId === task.id ? editingCell.field : null;

                return (
                  <tr key={task.id} className="table-row group">

                    {/* Checkbox */}
                    <td className="px-3 py-2">
                      <button
                        onClick={() => onToggleComplete(task)}
                        title={task.status === 'Done' ? 'Mark incomplete' : 'Mark complete'}
                        className="flex items-center justify-center hover:opacity-70 transition-opacity"
                      >
                        {task.status === 'Done'
                          ? <CheckCircle2 className="w-4 h-4" style={{ color: '#22c55e' }} />
                          : <Circle className="w-4 h-4" style={{ color: '#d1d5db' }} />
                        }
                      </button>
                    </td>

                    {/* Event column — read-only */}
                    {showEventColumn && (
                      <td className="px-4 py-2">
                        {onEventClick ? (
                          <button onClick={() => onEventClick(task)} className="hover:underline text-left" style={{ fontSize: 13, color: '#3b82f6' }}>
                            {task.eventName || task.eventId || '—'}
                          </button>
                        ) : (
                          <span style={{ fontSize: 13, color: '#374151' }}>{task.eventName || '—'}</span>
                        )}
                      </td>
                    )}

                    {/* Name cell */}
                    {/* maxWidth + overflow hidden are load-bearing: task names
                        are free text with no length limit, and a single long
                        unbroken one used to widen the table past the viewport
                        and scroll the whole page sideways. The StatusPill crash
                        (BUG-002) was masking this by killing the page first. */}
                    <td
                      className="px-4 py-2"
                      style={{
                        opacity: isSaving(task.id, 'name') ? 0.5 : 1,
                        outline: hasError(task.id, 'name') ? '1px solid #ef4444' : undefined,
                        maxWidth: 360,
                        overflow: 'hidden',
                      }}
                    >
                      {editing === 'name' ? (
                        <input
                          type="text"
                          value={editNameValue}
                          autoFocus
                          onChange={e => setEditNameValue(e.target.value)}
                          onBlur={() => saveNameEdit(task)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') saveNameEdit(task);
                            if (e.key === 'Escape') setEditingCell(null);
                          }}
                          style={{
                            fontSize: 13, width: '100%', minWidth: 120,
                            border: '1px solid #d1d5db', borderRadius: 4,
                            padding: '1px 4px', outline: 'none', color: '#374151',
                          }}
                        />
                      ) : (
                        <span
                          onClick={() => {
                            if (!onNameChange) return;
                            setEditNameValue(task.name);
                            setEditingCell({ taskId: task.id, field: 'name' });
                          }}
                          title={task.name || undefined}
                          className="block rounded"
                          style={{
                            fontSize: 13,
                            padding: '1px 2px',
                            cursor: onNameChange ? 'pointer' : 'default',
                            textDecoration: task.status === 'Done' ? 'line-through' : 'none',
                            color: task.status === 'Done' ? '#9ca3af' : task.name ? '#374151' : '#9ca3af',
                            minWidth: 80,
                            // Truncate rather than wrap: wrapping a 10k-character
                            // name gives a row hundreds of lines tall, which
                            // breaks the table just as badly in the other axis.
                            // The full value stays available via title and by
                            // clicking into the edit input.
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {task.name || (onNameChange ? '+ Add name' : 'Untitled')}
                        </span>
                      )}
                    </td>

                    {/* Owner cell */}
                    <td
                      className="px-4 py-2"
                      style={{
                        opacity: isSaving(task.id, 'owner') ? 0.5 : 1,
                        outline: hasError(task.id, 'owner') ? '1px solid #ef4444' : undefined,
                      }}
                    >
                      <div style={{ position: 'relative' }}>
                        {editing === 'owner' && onOwnerChange && (
                          <InlineOwnerPicker
                            task={task}
                            people={people}
                            groups={groups}
                            ownerMode={ownerMode}
                            onOwnerChange={(t, owners, ownerGroup, ownerIds, ownerGroupId) => {
                              setSavingCell({ taskId: t.id, field: 'owner' });
                              onOwnerChange(t, owners, ownerGroup, ownerIds, ownerGroupId);
                              setTimeout(
                                () => setSavingCell(prev => prev?.taskId === t.id && prev.field === 'owner' ? null : prev),
                                1500,
                              );
                              // multi mode: don't auto-close after each toggle
                              if (ownerMode !== 'multi') setEditingCell(null);
                            }}
                            onClose={() => setEditingCell(null)}
                          />
                        )}
                        <button
                          onClick={() => {
                            if (!onOwnerChange) return;
                            setEditingCell(editing === 'owner' ? null : { taskId: task.id, field: 'owner' });
                          }}
                          className="flex flex-wrap gap-1.5 items-center rounded"
                          style={{
                            textAlign: 'left',
                            padding: '1px 2px',
                            cursor: onOwnerChange ? 'pointer' : 'default',
                            minWidth: 40,
                          }}
                        >
                          {task.ownerGroup ? (
                            <GroupAvatar name={task.ownerGroup} size="sm" />
                          ) : task.owners.length > 0 ? (
                            task.owners.map((o, i) => <Avatar key={i} name={o} size="sm" />)
                          ) : (
                            <span style={{ fontSize: 13, color: '#9ca3af' }}>
                              {onOwnerChange ? '+ Assign' : '—'}
                            </span>
                          )}
                        </button>
                      </div>
                    </td>

                    {/* Due date cell */}
                    <td
                      className="px-4 py-2"
                      style={{
                        opacity: isSaving(task.id, 'due') ? 0.5 : 1,
                        outline: hasError(task.id, 'due') ? '1px solid #ef4444' : undefined,
                      }}
                    >
                      {editing === 'due' ? (
                        <input
                          type="date"
                          defaultValue={task.dueDate ?? ''}
                          autoFocus
                          onChange={e => {
                            if (!onDueDateChange) return;
                            const newDate = e.target.value || null;
                            triggerSave(task.id, 'due', () => onDueDateChange(task, newDate), t => t.dueDate, newDate);
                            setEditingCell(null);
                          }}
                          onBlur={() => setEditingCell(null)}
                          onKeyDown={e => { if (e.key === 'Escape') setEditingCell(null); }}
                          style={{
                            fontSize: 13, border: '1px solid #d1d5db', borderRadius: 4,
                            padding: '1px 4px', outline: 'none', cursor: 'pointer',
                          }}
                        />
                      ) : (
                        <span
                          onClick={() => {
                            if (!onDueDateChange) return;
                            setEditingCell({ taskId: task.id, field: 'due' });
                          }}
                          className="block rounded"
                          style={{
                            fontSize: 13,
                            padding: '1px 2px',
                            cursor: onDueDateChange ? 'pointer' : 'default',
                            color: isOverdue(task) ? '#ef4444' : task.dueDate ? '#374151' : '#9ca3af',
                          }}
                        >
                          {task.dueDate
                            ? new Date(task.dueDate + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                            : (onDueDateChange ? '+ Add date' : '—')}
                        </span>
                      )}
                    </td>

                    {/* Status cell — already interactive via StatusSelector */}
                    <td className="px-4 py-2">
                      <StatusSelector status={task.status} onChange={(s) => onStatusChange(task, s)} />
                    </td>

                    {/* Priority cell */}
                    {showPriorityColumn && (
                      <td
                        className="px-4 py-2"
                        style={{
                          opacity: isSaving(task.id, 'priority') ? 0.5 : 1,
                          outline: hasError(task.id, 'priority') ? '1px solid #ef4444' : undefined,
                        }}
                      >
                        {editing === 'priority' ? (
                          <select
                            value={task.priority}
                            autoFocus
                            onChange={e => {
                              if (!onPriorityChange) return;
                              const p = e.target.value as Priority;
                              triggerSave(task.id, 'priority', () => onPriorityChange(task, p), t => t.priority, p);
                              setEditingCell(null);
                            }}
                            onBlur={() => setEditingCell(null)}
                            style={{
                              fontSize: 13, border: '1px solid #d1d5db', borderRadius: 4,
                              padding: '2px 4px', outline: 'none', cursor: 'pointer',
                            }}
                          >
                            <option value="High">High</option>
                            <option value="Medium">Medium</option>
                            <option value="Low">Low</option>
                          </select>
                        ) : (
                          <span
                            onClick={() => {
                              if (!onPriorityChange) return;
                              setEditingCell({ taskId: task.id, field: 'priority' });
                            }}
                            className="block rounded"
                            style={{ padding: '1px 2px', cursor: onPriorityChange ? 'pointer' : 'default' }}
                          >
                            <PriorityTag priority={task.priority ?? 'Medium'} />
                          </span>
                        )}
                      </td>
                    )}

                    {/* Delete -- hidden unless the policy would actually allow
                        it. Ungated before, so an associate saw a trash icon on
                        every task, and the refused delete looked like the row
                        vanishing and then coming back on reload. */}
                    <td className="px-3 py-2">
                      {canDeleteTask(task.id) && (
                      <button
                        onClick={() => onDelete(task)}
                        title="Delete task"
                        className="btn-icon opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <Trash2 className="w-3.5 h-3.5" style={{ color: '#ef4444' }} />
                      </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
