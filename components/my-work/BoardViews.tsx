'use client';

import { useState, useMemo, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Status, Priority } from '@/lib/store';
import { StatusPill } from '@/components/shared/StatusPill';
import { ChevronLeft, ChevronRight, CalendarRange } from 'lucide-react';
import { DragDropContext, Droppable, Draggable, type DropResult } from '@hello-pangea/dnd';

// The board and the timeline, lifted out of my-work/page.tsx unchanged when
// the list view was rewritten. They answer a different question from the list
// -- "how is everything I own tracking" rather than "what do I do next" -- and
// both are still reached from the same view switcher.

export type WorkItemKind = 'event' | 'project' | 'task';

export interface WorkItem {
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

export function KindBadge({ kind }: { kind: WorkItemKind }) {
  const c = kindColor[kind];
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-full"
      style={{ fontSize: 11, fontWeight: 500, backgroundColor: c.bg, color: c.text, border: `1px solid ${c.border}` }}>
      {kindLabel[kind]}
    </span>
  );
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

// ---- Kanban View ----
const STATUS_COLUMNS: { key: Status; label: string; color: string }[] = [
  { key: 'Not started', label: 'Not Started', color: '#9ca3af' },
  { key: 'In progress', label: 'In Progress', color: '#3b82f6' },
  { key: 'Blocked', label: 'Blocked', color: '#ef4444' },
  { key: 'Done', label: 'Done', color: '#22c55e' },
];

// Dropping a card in another column sets that status. @hello-pangea/dnd carries
// keyboard dragging for free: focus a card, Space to lift, arrow keys to move,
// Space to drop -- which is also what makes the behaviour testable without
// simulating pointer physics.
export function KanbanView({ items, onStatusChange }: { items: WorkItem[]; onStatusChange: (item: WorkItem, s: Status) => void }) {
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

export function TimelineView({ items }: { items: WorkItem[] }) {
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
