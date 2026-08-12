'use client';

import { Check, GripVertical } from 'lucide-react';
import type { DraggableProvided, DraggableStateSnapshot } from '@hello-pangea/dnd';
import { MyTask, formatDue, isDone } from './types';

interface TaskRowProps {
  task: MyTask;
  /** Show which event or project this belongs to. Off inside a section that is
   *  already headed by that parent. */
  showParent?: boolean;
  selected?: boolean;
  onToggle: (task: MyTask) => void;
  onOpen: (task: MyTask) => void;
  dragProvided?: DraggableProvided;
  dragSnapshot?: DraggableStateSnapshot;
}

/**
 * A checkbox, a title, and whatever else has actually been filled in.
 *
 * Deliberately quiet: no priority tag, no status pill, no owner avatar, no
 * type badge. Every one of those was on the old row and none of them is
 * information you need while scanning your own list -- they are all reachable
 * by opening the task. What survives is the title and, only when set, a due
 * date and the parent it belongs to.
 *
 * The whole row is the click target for the drawer; the checkbox stops
 * propagation so ticking something off never opens anything.
 */
export function TaskRow({
  task, showParent, selected, onToggle, onOpen, dragProvided, dragSnapshot,
}: TaskRowProps) {
  const done = isDone(task);
  const due = formatDue(task.dueDate);

  return (
    <div
      ref={dragProvided?.innerRef}
      {...(dragProvided?.draggableProps ?? {})}
      className={`mw-row${done ? ' mw-row-done' : ''}${selected ? ' mw-row-selected' : ''}${dragSnapshot?.isDragging ? ' mw-row-dragging' : ''}`}
      style={dragProvided?.draggableProps?.style}
      role="button"
      tabIndex={0}
      aria-label={task.title || 'Untitled task'}
      onClick={() => onOpen(task)}
      onKeyDown={e => {
        if (e.key === 'Enter') { e.preventDefault(); onOpen(task); }
      }}
    >
      <span
        {...(dragProvided?.dragHandleProps ?? {})}
        className="mw-grip"
        aria-hidden={!dragProvided}
        onClick={e => e.stopPropagation()}
      >
        <GripVertical className="w-3.5 h-3.5" />
      </span>

      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`}
        className={`mw-check${done ? ' mw-check-done' : ''}`}
        onClick={e => { e.stopPropagation(); onToggle(task); }}
      >
        <Check className="w-3 h-3" strokeWidth={3} />
      </button>

      <span className="mw-title">{task.title || 'Untitled task'}</span>

      <span className="mw-meta">
        {due && (
          <span className={`mw-chip${due.overdue && !done ? ' mw-chip-overdue' : ''}`}>{due.label}</span>
        )}
        {showParent && task.parentKind !== 'personal' && (
          <span className="mw-chip mw-chip-parent">{task.parentName}</span>
        )}
      </span>
    </div>
  );
}
