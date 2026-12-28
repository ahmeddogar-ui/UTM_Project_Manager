'use client';

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, Status, Priority, isPersonalTask } from '@/lib/store';
import { TaskDetailDrawer, ParentOption } from '@/components/my-work/TaskDetailDrawer';
import { MyTask } from '@/components/my-work/types';
import { StatusSelector } from '@/components/shared/StatusSelector';
import { StatusPill } from '@/components/shared/StatusPill';
import {
  ChevronDown, ChevronLeft, ChevronRight, List, Kanban, GanttChart,
  CheckCircle2, Circle, CalendarRange, Plus, Search,
  CalendarDays, FolderOpen, CornerDownRight,
} from 'lucide-react';
import { MultiSelect } from '@/components/shared/MultiSelect';
import { CompletedToggle } from '@/components/shared/CompletedToggle';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';

type ViewMode = 'list' | 'kanban' | 'timeline';
type StatusFilter = Status | 'all';
type DueFilter = 'all' | 'overdue' | 'in-3' | 'in-5' | 'this-week';

// Each window is "from today up to and including N days out". They overlap on
// purpose — "due in 3 days" is a subset of "due this week", which is what
// somebody means when they narrow from one to the other.
const DUE_WINDOWS: { value: DueFilter; label: string; days?: number }[] = [
  { value: 'all', label: 'All dates' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'in-3', label: 'Due in 3 days', days: 3 },
  { value: 'in-5', label: 'Due in 5 days', days: 5 },
  { value: 'this-week', label: 'Due this week', days: 7 },
];
type TypeFilter = 'tasks' | 'events' | 'projects';

type WorkItemKind = 'event' | 'project' | 'task';

interface WorkItem {
  id: string;
  name: string;
  kind: WorkItemKind;
  eventType?: 'big' | 'small';
  priority?: Priority;
  owners: string[];
  status: Status;
  startDate: string | null;
  endDate: string | null;
  dueDate: string | null;
  createdAt: string | null;
  parentName: string;
  parentUrl: string | null;
  groupId: string;
}

function formatDate(str: string | null): string {
  if (!str) return '—';
  if (str.includes('-') && str.length >= 10) {
    const [y, m, d] = str.split('-');
    return `${d}/${m}/${y}`;
  }
  return str;
}

function parseToDate(str: string | null): Date | null {
  if (!str) return null;
  if (str.includes('/')) {
    const parts = str.split('/');
    if (parts.length === 3) return new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
  }
  if (str.includes('-')) {
    // Always use the date portion only (YYYY-MM-DD) to avoid UTC timezone shifts
    const [y, m, d] = str.substring(0, 10).split('-');
    return new Date(parseInt(y), parseInt(m) - 1, parseInt(d));
  }
  return null;
}

const kindLabel: Record<WorkItemKind, string> = {
  event: 'Event',
  project: 'Project',
  task: 'Task',
};

const kindColor: Record<WorkItemKind, { bg: string; text: string; border: string }> = {
  event: { bg: '#eff6ff', text: '#3b82f6', border: '#bfdbfe' },
  project: { bg: '#f0fdf4', text: '#16a34a', border: '#bbf7d0' },
  task: { bg: '#fff1f2', text: '#e11d48', border: '#fecdd3' },
};

function KindBadge({ kind }: { kind: WorkItemKind }) {
  const c = kindColor[kind];
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full"
      style={{ fontSize: 11, fontWeight: 500, backgroundColor: c.bg, color: c.text, border: `1px solid ${c.border}` }}>
      {kindLabel[kind]}
    </span>
  );
}

// ---- Inline task creation ----
//
// One row at the top of the list, in the list's own grid. A title is the whole
// form: Enter saves it and leaves the caret in an empty field for the next one,
// so a train of thought can be emptied without touching the mouse. Escape gives
// up. Everything else about a task -- when it is due, which event it belongs to
// -- is set afterwards by clicking it.
//
// The task is created with no parent: it belongs to whoever typed it and is
// invisible to everybody else until they attach it to something.
function AddTaskRow({ open, onOpenChange, onCreate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (title: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);

  const submit = async () => {
    const title = value.trim();
    if (!title || busy) return;
    // Cleared before the await so the next title can be typed while the first
    // is still in flight; the insert is optimistic, so the row is already there.
    setValue('');
    setBusy(true);
    const ok = await onCreate(title);
    setBusy(false);
    if (!ok) setValue(title);
    inputRef.current?.focus();
  };

  // Rendered only while active. The way in is the New Task button in the page
  // header -- a faint "Add a task" line sitting permanently in the table was
  // too quiet to find, which is the opposite of the point.
  if (!open) return null;

  return (
    <tr className="table-row" style={{ backgroundColor: '#fafafa' }}>
      <td className="px-3 py-2">
        <Plus className="w-4 h-4" style={{ color: '#9ca3af' }} />
      </td>
      <td className="px-4 py-2" colSpan={4}>
        <input
          ref={inputRef}
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') { e.preventDefault(); void submit(); }
            if (e.key === 'Escape') { e.preventDefault(); setValue(''); onOpenChange(false); }
          }}
          onBlur={() => { if (!value.trim()) onOpenChange(false); }}
          placeholder="Task name, then press Enter — Esc to close"
          aria-label="New task name"
          style={{
            fontSize: 13, width: '100%', border: 'none', outline: 'none',
            background: 'transparent', color: '#111827', padding: 0,
          }}
        />
      </td>
    </tr>
  );
}

// ---- Editable cells ----
//
// Each one is plain text until clicked, then the control it needs, then plain
// text again. The row does not change height and nothing opens over the top of
// it, so editing three things on one line is three clicks and no context loss.

const cellButton = {
  fontSize: 13, color: '#111827', textAlign: 'left' as const, width: '100%',
};

function DateCell({ item, onChange }: {
  item: WorkItem;
  onChange: (item: WorkItem, iso: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // A task has a due date; an event has an end date. A project has neither, so
  // there is nothing to open.
  const editable = item.kind === 'task' || item.kind === 'event';
  const current = item.dueDate || item.endDate;

  // One click, one calendar. Rendering the input still leaves the browser
  // waiting for a click on its little icon, which makes setting a date two
  // clicks and a small target. showPicker() opens it immediately.
  //
  // It is guarded twice: the method is recent enough to be missing, and it
  // throws outside a user gesture. Either way the input is already on screen
  // and typing into it still works, so a failure costs nothing.
  useEffect(() => {
    if (!editing) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    try { input.showPicker?.(); } catch { /* fall back to the field itself */ }
  }, [editing]);

  if (editing && editable) {
    return (
      <input
        ref={inputRef}
        type="date"
        defaultValue={current ? current.substring(0, 10) : ''}
        onChange={e => { onChange(item, e.target.value || null); setEditing(false); }}
        onBlur={() => setEditing(false)}
        onKeyDown={e => { if (e.key === 'Escape') setEditing(false); }}
        style={{
          fontSize: 12, padding: '1px 4px', borderRadius: 4,
          border: '1px solid #d1d5db', outline: 'none', backgroundColor: '#fff', color: '#111827',
        }}
      />
    );
  }

  if (!editable) {
    return <span style={{ fontSize: 13, color: '#9ca3af' }}>{formatDate(current)}</span>;
  }

  return (
    <button
      onClick={() => setEditing(true)}
      style={{ ...cellButton, color: current ? '#111827' : '#9ca3af' }}
      title={item.kind === 'task' ? 'Set a due date' : 'Set an end date'}
    >
      {current ? formatDate(current) : 'Set date'}
    </button>
  );
}

/**
 * "Add to an event or project", answered in place.
 *
 * A dropdown rather than the detail drawer: attaching a task is one decision,
 * and sliding a whole panel over the list to take it loses your place for no
 * gain. Events are listed before projects because a task raised from this page
 * is far more often about an event.
 */
function LinkParentDropdown({ options, onPick, onClose, onOpened }: {
  options: ParentOption[];
  onPick: (option: ParentOption) => void;
  onClose: () => void;
  onOpened: () => void;
}) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  // Everything in this list is a snapshot from the last load, which is up to
  // two minutes old -- long enough to offer an event somebody deleted while
  // this tab sat open. Re-read on open so the list is true at the moment it is
  // actually used; the options re-render underneath as the data lands.
  useEffect(() => {
    inputRef.current?.focus();
    onOpened();
    // Deliberately once, on mount. Re-running whenever onOpened's identity
    // changed would turn a dropdown into a polling loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = query.trim().toLowerCase();
  const matches = (kinds: ParentOption['kind'][]) =>
    options.filter(o =>
      kinds.includes(o.kind) &&
      (!q || o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q))
    );

  const events = matches(['event']);
  const projects = matches(['project', 'subproject']);
  const nothing = events.length === 0 && projects.length === 0;

  // Each row carries the icon its kind already uses elsewhere in the app --
  // FolderOpen and CornerDownRight are the same pair the Move dialog uses for
  // projects and their children -- so the dropdown reads as part of the
  // product rather than as a generic list.
  const iconFor = (o: ParentOption) => {
    if (o.kind === 'event') return <CalendarDays className="w-3.5 h-3.5 mw-link-icon" />;
    if (o.kind === 'subproject') return <CornerDownRight className="w-3.5 h-3.5 mw-link-icon" />;
    return <FolderOpen className="w-3.5 h-3.5 mw-link-icon" />;
  };

  const group = (label: string, list: ParentOption[]) => (
    list.length > 0 && (
      <div className="mw-link-section" key={label}>
        {/* Sticky, so the group you are scrolling through keeps saying which
            one it is. The count is there because "Projects 14" sets an
            expectation that "Projects" alone does not. */}
        <div className="mw-link-group">
          <span className="mw-link-group-text">{label}</span>
          <span className="mw-link-count">{list.length}</span>
          <span className="mw-link-rule" aria-hidden />
        </div>
        {list.map(o => (
          <button
            key={o.key}
            type="button"
            onClick={() => onPick(o)}
            className="mw-link-option"
            style={{ paddingLeft: 9 + (o.depth ?? 0) * 15 }}
          >
            {iconFor(o)}
            <span className="mw-link-label">{o.label}</span>
            {o.hint && <span className="mw-link-hint">{o.hint}</span>}
            <span className="mw-link-enter" aria-hidden>↵</span>
          </button>
        ))}
      </div>
    )
  );

  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="mw-link-menu" onClick={e => e.stopPropagation()}>
        <div className="mw-link-search">
          <Search className="w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') { e.preventDefault(); onClose(); }
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = events[0] ?? projects[0];
                if (first) onPick(first);
              }
            }}
            placeholder="Search events and projects"
            aria-label="Search events and projects"
            className="mw-link-input"
          />
        </div>
        <div className="mw-link-list">
          {nothing ? (
            <p className="mw-link-none">
              {options.length === 0 ? 'Nothing you can add a task to.' : 'Nothing matches that.'}
            </p>
          ) : (
            <>
              {group('Events', events)}
              {group('Projects', projects)}
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ---- List View ----
function ListView({
  items, onStatusChange, onCreate, onOpenTask, adding, onAddingChange,
  onDateChange, onLink, parentOptions, onRefresh,
}: {
  items: WorkItem[];
  onStatusChange: (item: WorkItem, s: Status) => void;
  onCreate: (title: string) => Promise<boolean>;
  onOpenTask: (item: WorkItem) => void;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
  onDateChange: (item: WorkItem, iso: string | null) => void;
  onLink: (item: WorkItem, option: ParentOption) => void;
  onRefresh: () => void;
  parentOptions: ParentOption[];
}) {
  const router = useRouter();
  const [linkingId, setLinkingId] = useState<string | null>(null);

  const handleClick = (item: WorkItem) => {
    if (item.kind === 'event') {
      router.push(`/${item.eventType === 'big' ? 'big-events' : 'small-events'}/${item.id}`);
    } else if (item.kind === 'project') {
      router.push(`/projects/${item.id}`);
    }
  };

  return (
    <div style={{ borderTop: '1px solid #f3f4f6' }}>
      <table className="w-full">
        <thead>
          <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
            <th className="table-header px-3 py-2 w-8"></th>
            <th className="table-header text-left px-4 py-2">Name</th>
            <th className="table-header text-left px-4 py-2 w-24">Type</th>
            <th className="table-header text-left px-4 py-2 w-28">Due / End</th>
            <th className="table-header text-left px-4 py-2 w-36">Status</th>
          </tr>
        </thead>
        <tbody>
          <AddTaskRow open={adding} onOpenChange={onAddingChange} onCreate={onCreate} />
          {items.length === 0 ? (
            <tr>
              <td colSpan={5} className="text-center py-16">
                <p style={{ fontSize: 13, color: '#374151', fontWeight: 500 }}>All clear</p>
                <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 4 }}>No items assigned to you</p>
              </td>
            </tr>
          ) : (
            items.map((item) => {
              const isDone = item.status === 'Done';
              // One text colour for every name on the page. The list used to
              // paint events blue and tasks pink, which made the Type column's
              // badge redundant and the page loud; the badge is the one place
              // that still carries colour, and it is enough.
              const doneStyle = isDone
                ? { textDecoration: 'line-through' as const, color: '#9ca3af' }
                : { color: '#111827' };
              return (
                <tr key={item.id} className="table-row group">
                  <td className="px-3 py-2">
                    <button
                      onClick={() => onStatusChange(item, isDone ? 'Not started' : 'Done')}
                      className="flex items-center justify-center hover:opacity-70 transition-opacity"
                    >
                      {isDone
                        ? <CheckCircle2 className="w-4 h-4" style={{ color: '#22c55e' }} />
                        : <Circle className="w-4 h-4" style={{ color: '#d1d5db' }} />
                      }
                    </button>
                  </td>
                  <td className="px-4 py-2">
                    {item.kind !== 'task' ? (
                      <button
                        onClick={() => handleClick(item)}
                        className="hover:underline text-left"
                        style={{ fontSize: 13, fontWeight: 500, color: isDone ? '#9ca3af' : '#111827', textDecoration: isDone ? 'line-through' : 'none' }}
                      >
                        {item.name || 'Untitled'}
                      </button>
                    ) : (
                      <div>
                        {/* The name opens the task, which is where a due date,
                            details and the event it belongs to are set. It was
                            inert text before; nothing else about the row moved. */}
                        <button
                          onClick={() => onOpenTask(item)}
                          className="text-left hover:underline"
                          style={{ fontSize: 13, display: 'block', ...doneStyle }}
                        >
                          {item.name || 'Untitled task'}
                        </button>
                        {item.parentName ? (
                          <button
                            onClick={() => item.parentUrl && router.push(item.parentUrl)}
                            className="hover:underline text-left"
                            style={{ fontSize: 11, color: '#9ca3af', marginTop: 2, display: 'block', cursor: item.parentUrl ? 'pointer' : 'default' }}
                          >
                            {item.parentName}
                          </button>
                        ) : (
                          <div className="relative" style={{ marginTop: 2 }}>
                            <button
                              onClick={() => setLinkingId(linkingId === item.id ? null : item.id)}
                              className="hover:underline text-left"
                              style={{ fontSize: 11, color: '#9ca3af', display: 'block' }}
                            >
                              Add to an event or project
                            </button>
                            {linkingId === item.id && (
                              <LinkParentDropdown
                                options={parentOptions}
                                onPick={option => { onLink(item, option); setLinkingId(null); }}
                                onClose={() => setLinkingId(null)}
                                onOpened={onRefresh}
                              />
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2"><KindBadge kind={item.kind} /></td>
                  <td className="table-cell px-4 py-2"><DateCell item={item} onChange={onDateChange} /></td>
                  <td className="px-4 py-2">
                    <StatusSelector status={item.status} onChange={(s) => onStatusChange(item, s)} />
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

// ---- Kanban View ----
const STATUS_COLUMNS: { key: Status; label: string; color: string }[] = [
  { key: 'Not started', label: 'Not Started', color: '#9ca3af' },
  { key: 'In progress', label: 'In Progress', color: '#3b82f6' },
  { key: 'Blocked', label: 'Blocked', color: '#ef4444' },
  { key: 'Done', label: 'Done', color: '#22c55e' },
];

// The board is draggable: dropping a card in another column sets that status.
//
// It previously took onStatusChange and never called it -- the cards were inert
// divs. TESTING_LOG.md told testers to "drag a card to a different column", so
// the page was documented as having an interaction it did not have.
//
// @hello-pangea/dnd was already a dependency (the marketing board uses it) and
// carries keyboard dragging for free: focus a card, Space to lift, arrow keys to
// move, Space to drop. That matters here because a mouse-only board is
// unusable for anyone not using a mouse, and it is also what makes the
// behaviour testable without simulating pointer physics.
function KanbanView({ items, onStatusChange }: { items: WorkItem[]; onStatusChange: (item: WorkItem, s: Status) => void }) {
  const router = useRouter();

  const handleClick = (item: WorkItem) => {
    if (item.kind === 'event') router.push(`/${item.eventType === 'big' ? 'big-events' : 'small-events'}/${item.id}`);
    else if (item.kind === 'project') router.push(`/projects/${item.id}`);
  };

  // Ids are unique per kind but not guaranteed across kinds, and the drag id
  // has to be unique across the whole board.
  const dragIdOf = (item: WorkItem) => `${item.kind}:${item.id}`;

  const handleDragEnd = (result: DropResult) => {
    const { destination, source, draggableId } = result;
    if (!destination) return;                                   // dropped outside
    if (destination.droppableId === source.droppableId) return; // same column, no change
    const item = items.find(i => dragIdOf(i) === draggableId);
    if (!item) return;
    onStatusChange(item, destination.droppableId as Status);
  };

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <div className="flex gap-4 overflow-x-auto pb-4">
        {STATUS_COLUMNS.map(col => {
          const colItems = items.filter(i => i.status === col.key);
          return (
            <div key={col.key} className="flex-shrink-0" style={{ width: 260 }}>
              <div className="flex items-center gap-2 mb-3 px-1">
                <div className="w-2 h-2 rounded-full" style={{ backgroundColor: col.color }} />
                <span style={{ fontSize: 12, fontWeight: 600, color: '#374151' }}>{col.label}</span>
                <span className="ml-auto px-1.5 py-0.5 rounded-full" style={{ fontSize: 11, backgroundColor: '#f3f4f6', color: '#6b7280' }}>
                  {colItems.length}
                </span>
              </div>
              <Droppable droppableId={col.key}>
                {(dropProvided, dropSnapshot) => (
                  <div
                    ref={dropProvided.innerRef}
                    {...dropProvided.droppableProps}
                    className="space-y-2"
                    style={{
                      minHeight: 60,
                      borderRadius: 8,
                      // Only while a card is over it, so the board stays calm at rest.
                      backgroundColor: dropSnapshot.isDraggingOver ? '#f9fafb' : 'transparent',
                      outline: dropSnapshot.isDraggingOver ? `1px dashed ${col.color}` : 'none',
                      transition: 'background-color 120ms ease',
                    }}
                  >
                    {colItems.length === 0 && !dropSnapshot.isDraggingOver && (
                      <div className="rounded-lg py-6 text-center" style={{ border: '1px dashed #e5e7eb', fontSize: 12, color: '#d1d5db' }}>
                        Empty
                      </div>
                    )}
                    {colItems.map((item, index) => (
                      <Draggable key={dragIdOf(item)} draggableId={dragIdOf(item)} index={index}>
                        {(dragProvided, dragSnapshot) => (
                          <div
                            ref={dragProvided.innerRef}
                            {...dragProvided.draggableProps}
                            {...dragProvided.dragHandleProps}
                            aria-label={`${item.name || 'Untitled'} — ${item.status}`}
                            className="rounded-lg px-3 py-2 flex items-center gap-2"
                            style={{
                              backgroundColor: '#ffffff',
                              border: '1px solid #f3f4f6',
                              boxShadow: dragSnapshot.isDragging ? '0 6px 16px rgba(0,0,0,0.12)' : '0 1px 2px rgba(0,0,0,0.04)',
                              cursor: 'grab',
                              ...dragProvided.draggableProps.style,
                            }}
                          >
                            <KindBadge kind={item.kind} />
                            {item.kind !== 'task' ? (
                              <button onClick={() => handleClick(item)} className="hover:underline text-left flex-1 min-w-0"
                                style={{ fontSize: 13, fontWeight: 500, color: '#3b82f6', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.name || 'Untitled'}
                              </button>
                            ) : (
                              <span className="flex-1 min-w-0"
                                style={{ fontSize: 13, fontWeight: 500, color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {item.name || 'Untitled task'}
                              </span>
                            )}
                          </div>
                        )}
                      </Draggable>
                    ))}
                    {dropProvided.placeholder}
                  </div>
                )}
              </Droppable>
            </div>
          );
        })}
      </div>
    </DragDropContext>
  );
}

// ---- Timeline View ----

function getMonday(d: Date): Date {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function shiftDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function getItemRange(item: WorkItem): { start: Date; end: Date } | null {
  const rawStart = parseToDate(item.createdAt) ?? parseToDate(item.startDate);
  const end = parseToDate(item.dueDate) ?? parseToDate(item.endDate);
  if (!end) return null;
  const start = rawStart ?? end; // tasks with no createdAt show as single-day bar at due date
  return { start, end: end < start ? start : end };
}

function TimelineView({ items }: { items: WorkItem[] }) {
  const router = useRouter();

  const todayFlat = useMemo(() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);

  const thisWeekMonday = useMemo(() => getMonday(todayFlat), [todayFlat]);

  const [weekOffset, setWeekOffset] = useState(0);
  const [hasAutoJumped, setHasAutoJumped] = useState(false);

  useEffect(() => {
    if (hasAutoJumped || items.length === 0) return;
    const weekEnd = shiftDays(thisWeekMonday, 6);
    const hasThisWeek = items.some(item => {
      const r = getItemRange(item);
      return r !== null && r.start <= weekEnd && r.end >= thisWeekMonday;
    });
    if (!hasThisWeek) {
      const upcoming = items
        .map(item => getItemRange(item))
        .filter((r): r is { start: Date; end: Date } => r !== null && r.start > weekEnd)
        .sort((a, b) => a.start.getTime() - b.start.getTime());
      if (upcoming.length > 0) {
        const targetMonday = getMonday(upcoming[0].start);
        const diff = Math.round((targetMonday.getTime() - thisWeekMonday.getTime()) / (7 * 86400000));
        setWeekOffset(diff);
      }
    }
    setHasAutoJumped(true);
  }, [items, hasAutoJumped, thisWeekMonday]);

  const weekStart = useMemo(() => shiftDays(thisWeekMonday, weekOffset * 7), [thisWeekMonday, weekOffset]);
  const weekEnd = useMemo(() => shiftDays(weekStart, 6), [weekStart]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, i) => shiftDays(weekStart, i)), [weekStart]);

  const weekItems = useMemo(() =>
    items.filter(item => {
      const r = getItemRange(item);
      return r !== null && r.start <= weekEnd && r.end >= weekStart;
    }),
    [items, weekStart, weekEnd]
  );

  const undatedItems = useMemo(() => items.filter(item => getItemRange(item) === null), [items]);

  const statusBarColor: Record<Status, string> = {
    'Not started': '#d1d5db',
    'In progress': '#3b82f6',
    'Done': '#22c55e',
    'Blocked': '#ef4444',
    'N/A': '#9ca3af',
  };

  const handleClick = (item: WorkItem) => {
    if (item.kind === 'event') router.push(`/${item.eventType === 'big' ? 'big-events' : 'small-events'}/${item.id}`);
    else if (item.kind === 'project') router.push(`/projects/${item.id}`);
  };

  const isToday = (d: Date) =>
    d.getFullYear() === todayFlat.getFullYear() &&
    d.getMonth() === todayFlat.getMonth() &&
    d.getDate() === todayFlat.getDate();

  const weekLabel = `${DAY_NAMES[0]} ${weekStart.getDate()} ${MONTH_SHORT[weekStart.getMonth()]} – ${DAY_NAMES[6]} ${weekEnd.getDate()} ${MONTH_SHORT[weekEnd.getMonth()]}${weekStart.getFullYear() !== weekEnd.getFullYear() ? ' ' + weekEnd.getFullYear() : ''}, ${weekStart.getFullYear()}`;

  const NAME_COL = 192;

  function getBarStyle(item: WorkItem): { left: string; right: string; color: string } | null {
    const r = getItemRange(item);
    if (!r) return null;
    const clampedStart = r.start < weekStart ? weekStart : r.start;
    const clampedEnd = r.end > weekEnd ? weekEnd : r.end;
    const startDay = Math.round((clampedStart.getTime() - weekStart.getTime()) / 86400000);
    const endDay = Math.round((clampedEnd.getTime() - weekStart.getTime()) / 86400000);
    const isClamped = r.start < weekStart;
    return {
      left: isClamped ? '0%' : `${((startDay + 0.5) / 7) * 100}%`,
      right: `calc(${((6.5 - endDay) / 7) * 100}% - 4px)`,
      color: item.kind === 'task' ? '#f43f5e' : (statusBarColor[item.status] ?? '#d1d5db'),
    };
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setWeekOffset(o => o - 1)}
            className="flex items-center justify-center w-7 h-7 rounded-md hover:bg-gray-100 transition-colors"
            style={{ border: '1px solid #e5e7eb' }}
            title="Previous week"
          >
            <ChevronLeft className="w-4 h-4" style={{ color: '#374151' }} />
          </button>
          <button
            onClick={() => setWeekOffset(o => o + 1)}
            className="flex items-center justify-center w-7 h-7 rounded-md hover:bg-gray-100 transition-colors"
            style={{ border: '1px solid #e5e7eb' }}
            title="Next week"
          >
            <ChevronRight className="w-4 h-4" style={{ color: '#374151' }} />
          </button>
          <span style={{ fontSize: 13, fontWeight: 500, color: '#111827' }}>{weekLabel}</span>
        </div>
        {weekOffset !== 0 && (
          <button
            onClick={() => setWeekOffset(0)}
            className="px-3 py-1 rounded-md hover:bg-gray-100 transition-colors"
            style={{ fontSize: 12, color: '#6b7280', border: '1px solid #e5e7eb' }}
          >
            Today
          </button>
        )}
      </div>

      <div style={{ borderTop: '1px solid #f3f4f6' }}>
        <div className="flex" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <div style={{ width: NAME_COL, flexShrink: 0 }} />
          {weekDays.map((day, idx) => {
            const today = isToday(day);
            return (
              <div key={idx} className="flex-1 text-center py-2"
                style={{ borderLeft: '1px solid #f3f4f6', backgroundColor: today ? '#eff6ff' : undefined }}>
                <div style={{ fontSize: 10, fontWeight: 500, textTransform: 'uppercase', letterSpacing: '0.06em', color: today ? '#3b82f6' : '#9ca3af' }}>
                  {DAY_NAMES[idx]}
                </div>
                <div style={{ fontSize: 13, fontWeight: today ? 700 : 400, color: today ? '#3b82f6' : '#374151', marginTop: 1 }}>
                  {day.getDate()}
                </div>
              </div>
            );
          })}
        </div>

        {weekItems.length === 0 ? (
          <div className="py-12 text-center">
            <p style={{ fontSize: 13, color: '#374151', fontWeight: 500 }}>Nothing this week</p>
            <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 4 }}>Use the arrows to navigate to another week</p>
          </div>
        ) : (
          weekItems.map(item => {
            const bar = getBarStyle(item);
            return (
              <div key={item.id} className="flex items-center group" style={{ height: 44, borderBottom: '1px solid #f9fafb' }}>
                <div className="flex items-center gap-1.5 flex-shrink-0 pr-3" style={{ width: NAME_COL }}>
                  <KindBadge kind={item.kind} />
                  {item.kind !== 'task' ? (
                    <button onClick={() => handleClick(item)} className="hover:underline truncate text-left"
                      style={{ fontSize: 12, color: '#3b82f6', maxWidth: 120 }}>
                      {item.name || 'Untitled'}
                    </button>
                  ) : (
                    <span className="truncate" style={{ fontSize: 12, color: '#374151', maxWidth: 120 }}>
                      {item.name || 'Untitled'}
                    </span>
                  )}
                </div>
                <div className="flex-1 relative h-full">
                  {weekDays.map((day, idx) => (
                    <div key={idx} className="absolute top-0 bottom-0"
                      style={{
                        left: `${(idx / 7) * 100}%`,
                        width: `${100 / 7}%`,
                        backgroundColor: isToday(day) ? '#f0f7ff' : undefined,
                        borderLeft: '1px solid #f3f4f6',
                      }}
                    />
                  ))}
                  {bar && (
                    <div
                      className="absolute top-1/2 -translate-y-1/2 rounded cursor-default"
                      style={{
                        left: bar.left, right: bar.right,
                        height: 20, backgroundColor: bar.color,
                        opacity: 0.85, zIndex: 1,
                      }}
                      title={`${item.name}: created ${formatDate(item.createdAt ?? item.startDate)} → due ${formatDate(item.dueDate ?? item.endDate)}`}
                    />
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {undatedItems.length > 0 && (
        <div className="mt-6">
          <div className="section-label mb-2">No dates</div>
          <div className="space-y-1">
            {undatedItems.map(item => (
              <div key={item.id} className="flex items-center gap-3 py-2 px-3 rounded-md"
                style={{ backgroundColor: '#f9fafb' }}>
                <CalendarRange className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#d1d5db' }} />
                <KindBadge kind={item.kind} />
                <span style={{ fontSize: 13, color: '#374151' }}>{item.name || 'Untitled'}</span>
                {item.parentName && <span style={{ fontSize: 12, color: '#9ca3af' }}>— {item.parentName}</span>}
                <div className="ml-auto"><StatusPill status={item.status} /></div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Main Page ----
export default function MyWorkPage() {
  const {
    tasks, smallEvents, bigEvents, projects, projectItems, groups, people,
    currentUserName, currentPersonId, updateTaskStatus, updateSmallEvent, updateBigEvent, updateProject,
    updateTaskName, updateTaskNotes, updateTaskDueDate,
    createPersonalTask, setTaskParent, deleteTask, canEditEntity, canDeleteTask,
    getVisibleEventIds, getVisibleProjectIds, refreshAll,
  } = useApp();

  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const [addingTask, setAddingTask] = useState(false);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('mywork-view') as ViewMode) ?? 'list';
    }
    return 'list';
  });
  const [viewDropdownOpen, setViewDropdownOpen] = useState(false);

  const [ownerFilter, setOwnerFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [dueFilter, setDueFilter] = useState<DueFilter>('all');
  // Empty means every type, matching every other filter on this page and the
  // ones in TasksTable and EventsTable. It used to start with all three
  // selected, which rendered the control highlighted and reading "3 selected"
  // before anybody had filtered anything -- a filter announcing itself as
  // active while narrowing nothing.
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [showCompleted, setShowCompleted] = useState(false);

  useEffect(() => {
    localStorage.setItem('mywork-view', viewMode);
  }, [viewMode]);

  const visibleEventIds = getVisibleEventIds();
  const visibleProjectIds = getVisibleProjectIds();

  // Matched on person id, not display name -- see the note in my-tasks. A
  // rename used to silently empty this page of everything held via a group.
  const myGroupIds = useMemo(
    () => groups.filter(g => g.memberIds.includes(currentPersonId)).map(g => g.id),
    [groups, currentPersonId]
  );

  // Ownership is matched on person id, with the display name kept only as a
  // fallback for rows written before ownerIds existed.
  //
  // This used to be a bare `owners.includes(currentUserName)`, and that was
  // BUG-004 wearing a different hat: two people can share a display name
  // (production has two "Alex Example"), so each of them saw the other's
  // events and projects as their own work -- and renaming anyone silently
  // emptied this page of every event and project they owned. The tasks branch
  // below already matched on id; events and projects were never converted.
  //
  // ownerIds is index-aligned with owners and was already being loaded, so the
  // correct value was in memory the whole time.
  const ownsEntity = useCallback(
    (owners: string[], ownerIds?: (string | null)[]) => {
      if (ownerIds && ownerIds.length > 0) {
        if (ownerIds.some(id => id != null && id === currentPersonId)) return true;
        // Only fall back to the name for slots with no id recorded, so a legacy
        // row still works without re-opening the collision for resolved ones.
        return owners.some((name, i) => ownerIds[i] == null && name === currentUserName);
      }
      return owners.includes(currentUserName);
    },
    [currentPersonId, currentUserName]
  );

  const workItems = useMemo<WorkItem[]>(() => {
    const items: WorkItem[] = [];

    bigEvents
      .filter(e => visibleEventIds.includes(e.id) && ownsEntity(e.owners, e.ownerIds))
      .forEach(e => items.push({
        id: e.id, name: e.name, kind: 'event', eventType: 'big',
        priority: e.priority, owners: e.owners, status: e.status,
        startDate: e.startDate, endDate: e.endDate, dueDate: null,
        createdAt: e.createdAt,
        parentName: '', parentUrl: null, groupId: e.id,
      }));

    smallEvents
      .filter(e => visibleEventIds.includes(e.id) && ownsEntity(e.owners, e.ownerIds))
      .forEach(e => items.push({
        id: e.id, name: e.name, kind: 'event', eventType: 'small',
        priority: e.priority, owners: e.owners, status: e.status,
        startDate: e.startDate, endDate: e.endDate, dueDate: null,
        createdAt: e.createdAt,
        parentName: '', parentUrl: null, groupId: e.id,
      }));

    projects
      .filter(p => visibleProjectIds.includes(p.id) && ownsEntity(p.owners, p.ownerIds))
      .forEach(p => items.push({
        id: p.id, name: p.name, kind: 'project',
        owners: p.owners, status: p.status,
        startDate: null, endDate: null, dueDate: null,
        createdAt: p.createdAt,
        parentName: '', parentUrl: null, groupId: p.id,
      }));

    tasks
      .filter(t => {
        // A task with no parent is personal: private to whoever owns it, and
        // reachable from nowhere else, so it is listed on ownership alone.
        if (isPersonalTask(t)) return t.ownerId === currentPersonId || t.createdBy === currentPersonId;
        const isVisible =
          (t.eventId != null && visibleEventIds.includes(t.eventId)) ||
          (t.projectId != null && visibleProjectIds.includes(t.projectId));
        if (!isVisible) return false;
        const mine = t.ownerId ? t.ownerId === currentPersonId : t.owner === currentUserName;
        return mine || (t.ownerGroupId !== null && myGroupIds.includes(t.ownerGroupId));
      })
      .forEach(t => {
        if (!t.eventId && !t.projectId) {
          items.push({
            id: t.id, name: t.task, kind: 'task',
            owners: t.owner ? [t.owner] : [],
            status: t.status,
            startDate: null, endDate: null, dueDate: t.dueDate,
            createdAt: t.createdAt,
            parentName: '', parentUrl: null,
            groupId: 'personal',
          });
        } else if (t.eventId) {
          const isSmall = smallEvents.some(e => e.id === t.eventId);
          const parentEvent = isSmall
            ? smallEvents.find(e => e.id === t.eventId)
            : bigEvents.find(e => e.id === t.eventId);
          items.push({
            id: t.id, name: t.task, kind: 'task',
            owners: t.owner ? [t.owner] : [],
            status: t.status,
            startDate: null, endDate: null, dueDate: t.dueDate,
            createdAt: t.createdAt,
            parentName: parentEvent?.name ?? t.eventId,
            parentUrl: `/${isSmall ? 'small-events' : 'big-events'}/${t.eventId}`,
            priority: parentEvent?.priority,
            groupId: t.eventId,
          });
        } else if (t.projectId) {
          const rootProject = projects.find(p => p.id === t.projectId);
          const immediateParentId = t.parentProjectItemId ?? t.projectId!;
          items.push({
            id: t.id, name: t.task, kind: 'task',
            owners: t.owner ? [t.owner] : [],
            status: t.status,
            startDate: null, endDate: null, dueDate: t.dueDate,
            createdAt: t.createdAt,
            parentName: rootProject?.name ?? t.projectId ?? '',
            parentUrl: `/projects/${immediateParentId}`,
            groupId: t.projectId!,
          });
        }
      });

    return items;
  }, [tasks, smallEvents, bigEvents, projects, currentUserName, currentPersonId, myGroupIds, visibleEventIds, visibleProjectIds, ownsEntity]);

  const filteredItems = useMemo(() => {
    return workItems.filter(item => {
      // An empty type filter is no filter at all.
      if (typeFilter.length > 0) {
        if (item.kind === 'task' && !typeFilter.includes('tasks')) return false;
        if (item.kind === 'project' && !typeFilter.includes('projects')) return false;
        if (item.kind === 'event' && !typeFilter.includes('events')) return false;
      }
      // Two ways to see finished work, and they must agree. Asking the Status
      // filter for "Done" used to return nothing, because this line ran first
      // and removed every completed item before the status check could admit
      // it -- the two controls fought and the filter always lost. Either one
      // now reveals completed items, for tasks, events and projects alike.
      const wantsCompleted = showCompleted || statusFilter === 'Done';
      if (!wantsCompleted && item.status === 'Done') return false;

      if (ownerFilter !== 'all') {
        if (ownerFilter === '' && item.owners.length > 0) return false;
        if (ownerFilter !== '' && !item.owners.includes(ownerFilter)) return false;
      }
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;

      if (dueFilter !== 'all') {
        const d = parseToDate(item.dueDate ?? item.endDate);
        // Compared date-to-date, never against `new Date()`. Using the current
        // instant meant something due today was already "not this week" by the
        // afternoon, because midnight today sorts before 3pm today.
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        if (dueFilter === 'overdue') {
          if (!d || item.status === 'Done' || d >= today) return false;
        } else {
          const days = DUE_WINDOWS.find(w => w.value === dueFilter)?.days;
          if (!d || days === undefined) return false;
          const limit = new Date(today);
          limit.setDate(limit.getDate() + days);
          if (d < today || d > limit) return false;
        }
      }
      return true;
    });
  }, [workItems, showCompleted, ownerFilter, statusFilter, typeFilter, dueFilter]);

  // Every event, project and subproject this person may put a task into.
  //
  // Order is deliberate and is NOT re-sorted downstream: events alphabetically,
  // then each project followed immediately by its own subprojects, depth-first
  // and alphabetical at every level. A flat A-Z list of subprojects mixed in
  // with projects reads as noise -- "Design" tells you nothing until you can
  // see which project it hangs under.
  const parentOptions = useMemo<ParentOption[]>(() => {
    const byName = <T extends { name: string; id: string }>(list: T[]) =>
      [...list].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));

    const opts: ParentOption[] = [];

    // No "Big event" / "Small event" line under each name. The list is already
    // headed "Events", so repeating the kind on every row is a second line of
    // text per option that narrows nothing -- and it made a list of ten events
    // twice as tall as it needed to be.
    for (const e of byName(bigEvents)) {
      if (visibleEventIds.includes(e.id) && canEditEntity('big', e.id)) {
        opts.push({ key: `event:${e.id}`, id: e.id, kind: 'event', eventType: 'big', label: e.name || e.id });
      }
    }
    for (const e of byName(smallEvents)) {
      if (visibleEventIds.includes(e.id) && canEditEntity('small', e.id)) {
        opts.push({ key: `event:${e.id}`, id: e.id, kind: 'event', eventType: 'small', label: e.name || e.id });
      }
    }

    const walkSubprojects = (rootProjectId: string, parentItemId: string | null, depth: number) => {
      const children = byName(
        projectItems.filter(i =>
          i.itemType === 'subproject' &&
          i.rootProjectId === rootProjectId &&
          (i.parentItemId ?? null) === parentItemId
        )
      );
      for (const item of children) {
        if (canEditEntity('subproject', item.id)) {
          opts.push({
            key: `subproject:${item.id}`, id: item.id, kind: 'subproject',
            rootProjectId: item.rootProjectId,
            label: item.name || 'Untitled subproject',
            depth,
          });
        }
        walkSubprojects(rootProjectId, item.id, depth + 1);
      }
    };

    for (const p of byName(projects)) {
      if (!visibleProjectIds.includes(p.id)) continue;
      if (canEditEntity('project', p.id)) {
        opts.push({ key: `project:${p.id}`, id: p.id, kind: 'project', label: p.name || p.id, depth: 0 });
      }
      walkSubprojects(p.id, null, 1);
    }

    return opts;
  }, [bigEvents, smallEvents, projects, projectItems, visibleEventIds, visibleProjectIds, canEditEntity]);

  // The drawer works on the raw task, not the flattened WorkItem, so that it
  // can read notes and the exact parent columns.
  const openTask = useMemo<MyTask | null>(() => {
    const t = tasks.find(x => x.id === openTaskId);
    if (!t) return null;
    let parentKind: MyTask['parentKind'] = 'personal';
    let parentId: string | null = null;
    let parentName = '';
    let parentUrl: string | null = null;
    if (t.parentProjectItemId) {
      parentKind = 'subproject';
      parentId = t.parentProjectItemId;
      parentName = projectItems.find(i => i.id === t.parentProjectItemId)?.name || 'Subproject';
      parentUrl = `/projects/${t.parentProjectItemId}`;
    } else if (t.projectId) {
      parentKind = 'project';
      parentId = t.projectId;
      parentName = projects.find(p => p.id === t.projectId)?.name || t.projectId;
      parentUrl = `/projects/${t.projectId}`;
    } else if (t.eventId) {
      parentKind = 'event';
      parentId = t.eventId;
      const isBig = bigEvents.some(e => e.id === t.eventId);
      parentName = (isBig ? bigEvents : smallEvents).find(e => e.id === t.eventId)?.name || t.eventId;
      parentUrl = `/${isBig ? 'big-events' : 'small-events'}/${t.eventId}`;
    }
    return {
      id: t.id, title: t.task, status: t.status, dueDate: t.dueDate,
      notes: t.notes ?? '', createdAt: t.createdAt,
      parentKind, parentId, parentName, parentUrl,
      canDelete: canDeleteTask(t.id),
    };
  }, [tasks, openTaskId, projects, projectItems, bigEvents, smallEvents, canDeleteTask]);

  const handleCreateTask = useCallback(async (title: string) => {
    return (await createPersonalTask(title)) !== null;
  }, [createPersonalTask]);

  const handleMove = useCallback((taskId: string, option: ParentOption | null) => {
    if (!option) { void setTaskParent(taskId, null); return; }
    if (option.kind === 'event') { void setTaskParent(taskId, { eventId: option.id }); return; }
    if (option.kind === 'project') { void setTaskParent(taskId, { projectId: option.id }); return; }
    void setTaskParent(taskId, { projectId: option.rootProjectId ?? null, parentProjectItemId: option.id });
  }, [setTaskParent]);

  // A task's due date; an event's end date. Both are stored ISO, which is what
  // <input type="date"> hands back, so no reformatting happens here.
  const handleDateChange = (item: WorkItem, iso: string | null) => {
    if (item.kind === 'task') { updateTaskDueDate(item.id, iso); return; }
    if (item.kind === 'event') {
      if (item.eventType === 'big') updateBigEvent(item.id, { endDate: iso });
      else updateSmallEvent(item.id, { endDate: iso });
    }
  };

  const handleStatusChange = (item: WorkItem, s: Status) => {
    if (item.kind === 'task') {
      updateTaskStatus(item.id, s);
    } else if (item.kind === 'event') {
      if (item.eventType === 'big') updateBigEvent(item.id, { status: s });
      else updateSmallEvent(item.id, { status: s });
    } else if (item.kind === 'project') {
      updateProject(item.id, { status: s });
    }
  };

  const VIEW_OPTIONS: { key: ViewMode; label: string; icon: React.ReactNode }[] = [
    { key: 'list', label: 'List', icon: <List className="w-3.5 h-3.5" /> },
    { key: 'kanban', label: 'Kanban', icon: <Kanban className="w-3.5 h-3.5" /> },
    { key: 'timeline', label: 'Timeline', icon: <GanttChart className="w-3.5 h-3.5" /> },
  ];

  const currentView = VIEW_OPTIONS.find(v => v.key === viewMode)!;

  const selectStyle = {
    height: 28, padding: '0 8px', border: '1px solid #e5e7eb',
    borderRadius: 6, fontSize: 12, color: '#374151', backgroundColor: '#ffffff', outline: 'none',
  } as const;

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-start justify-between mb-6">
          <div>
            <h1 className="page-title">My Work</h1>
            <p className="page-subtitle">{filteredItems.length} item{filteredItems.length !== 1 ? 's' : ''} assigned to {currentUserName}</p>
          </div>

          <div className="flex items-center gap-2">
          {/* The same button All Tasks uses, in the same place, so the two
              pages agree on where "make a new task" lives. It opens the inline
              row in the list rather than a drawer -- the point of this page is
              that capture costs a title and nothing else. */}
          {viewMode === 'list' && (
            <button
              onClick={() => setAddingTask(true)}
              className="btn-primary flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              New Task
            </button>
          )}

          <div className="relative">
            <button
              onClick={() => setViewDropdownOpen(o => !o)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md transition-colors hover:bg-[#efefef]"
              style={{ fontSize: 13, color: '#374151', border: '1px solid #e5e7eb', backgroundColor: '#ffffff' }}
            >
              {currentView.icon}
              {currentView.label}
              <ChevronDown className="w-3.5 h-3.5 opacity-50" />
            </button>
            {viewDropdownOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setViewDropdownOpen(false)} />
                <div className="absolute right-0 mt-1 rounded-md py-1 z-50"
                  style={{ width: 140, backgroundColor: '#ffffff', border: '1px solid #e5e7eb', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}>
                  {VIEW_OPTIONS.map(v => (
                    <button key={v.key}
                      onClick={() => { setViewMode(v.key); setViewDropdownOpen(false); }}
                      className="w-full text-left flex items-center gap-2 px-3 py-2 hover:bg-gray-50 transition-colors"
                      style={{ fontSize: 13, fontWeight: viewMode === v.key ? 500 : 400, color: '#374151' }}>
                      {v.icon}
                      {v.label}
                      {viewMode === v.key && <span className="ml-auto text-green-500">✓</span>}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 mb-5">
          <div>
            <div className="section-label mb-1">Owner</div>
            <select value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} style={selectStyle}>
              <option value="all">All owners</option>
              {people.map(p => <option key={p.id} value={p.name}>{p.name}</option>)}
            </select>
          </div>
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
              {DUE_WINDOWS.map(w => (
                <option key={w.value} value={w.value}>{w.label}</option>
              ))}
            </select>
          </div>
          <MultiSelect
            label="Types"
            options={[
              { value: 'tasks', label: 'Tasks' },
              { value: 'events', label: 'Events' },
              { value: 'projects', label: 'Projects' },
            ]}
            selected={typeFilter}
            onChange={setTypeFilter}
            allLabel="All types"
          />
          <CompletedToggle checked={showCompleted} onChange={setShowCompleted} />
        </div>

        {viewMode === 'list' && (
          <ListView
            items={filteredItems}
            onStatusChange={handleStatusChange}
            onCreate={handleCreateTask}
            onOpenTask={item => setOpenTaskId(item.id)}
            adding={addingTask}
            onAddingChange={setAddingTask}
            onDateChange={handleDateChange}
            onLink={(item, option) => handleMove(item.id, option)}
            parentOptions={parentOptions}
            onRefresh={() => { void refreshAll(); }}
          />
        )}
        {viewMode === 'kanban' && (
          <KanbanView items={filteredItems} onStatusChange={handleStatusChange} />
        )}
        {viewMode === 'timeline' && (
          <TimelineView items={filteredItems} />
        )}
      </div>

      <TaskDetailDrawer
        task={openTask}
        parentOptions={parentOptions}
        onClose={() => setOpenTaskId(null)}
        onRename={(id, title) => updateTaskName(id, title)}
        onNotes={(id, notes) => updateTaskNotes(id, notes)}
        onDueDate={(id, due) => updateTaskDueDate(id, due)}
        onMove={handleMove}
        onDelete={id => { void deleteTask(id); }}
      />
    </div>
  );
}
