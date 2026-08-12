'use client';

import { useEffect, useRef, useState } from 'react';
import { X, Trash2, CalendarDays, AlignLeft, FolderOpen, ExternalLink } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { MyTask, toDateInput } from './types';

export interface ParentOption {
  key: string;
  label: string;
  kind: 'event' | 'project';
  eventType?: 'big' | 'small';
  id: string;
}

interface TaskDetailDrawerProps {
  task: MyTask | null;
  parentOptions: ParentOption[];
  onClose: () => void;
  onRename: (id: string, title: string) => void;
  onNotes: (id: string, notes: string) => void;
  onDueDate: (id: string, due: string | null) => void;
  onMove: (id: string, option: ParentOption | null) => void;
  onDelete: (id: string) => void;
}

/**
 * Progressive disclosure, and nothing more.
 *
 * Everything that used to be a column in the table -- due date, notes, which
 * event it belongs to -- lives here, one click off the list, and every field is
 * optional. Opening this is never required to create or to complete a task; it
 * exists for the minority of rows that need more than a sentence.
 *
 * Each field commits on blur rather than behind a Save button, so there is no
 * state to lose and no dialog to dismiss. Escape closes.
 */
export function TaskDetailDrawer({
  task, parentOptions, onClose, onRename, onNotes, onDueDate, onMove, onDelete,
}: TaskDetailDrawerProps) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTitle(task?.title ?? '');
    setNotes(task?.notes ?? '');
    setConfirmDelete(false);
  }, [task]);

  useEffect(() => {
    if (!task) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [task, onClose]);

  if (!task) return null;

  const commitTitle = () => {
    const next = title.trim();
    if (next && next !== task.title) onRename(task.id, next);
    else if (!next) setTitle(task.title);
  };

  const commitNotes = () => {
    if (notes !== task.notes) onNotes(task.id, notes);
  };

  const currentParentKey = task.parentKind === 'personal'
    ? ''
    : `${task.parentKind}:${task.parentId}`;

  // The task may live somewhere the picker cannot offer -- inside a subproject,
  // or on an event this person can see but not write to. Showing "Personal" in
  // that case would be a lie one careless click away from detaching the task,
  // so the real parent is added as a disabled entry instead.
  const parentIsOffered = parentOptions.some(o => o.key === currentParentKey);

  return (
    <>
      <div className="mw-drawer-scrim" onClick={onClose} />
      <aside className="mw-drawer" role="dialog" aria-label="Task details">
        <header className="mw-drawer-head">
          <button type="button" onClick={onClose} className="btn-icon" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
          {task.canDelete && (
            confirmDelete ? (
              <div className="flex items-center gap-2">
                <span style={{ fontSize: 12, color: '#6b7280' }}>Delete?</span>
                <button
                  type="button"
                  className="mw-danger-btn"
                  onClick={() => { onDelete(task.id); onClose(); }}
                >
                  Delete
                </button>
                <button type="button" className="mw-quiet-btn" onClick={() => setConfirmDelete(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="btn-icon"
                aria-label="Delete task"
              >
                <Trash2 className="w-4 h-4" style={{ color: '#ef4444' }} />
              </button>
            )
          )}
        </header>

        <div className="mw-drawer-body">
          <textarea
            ref={titleRef}
            value={title}
            onChange={e => setTitle(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); commitTitle(); titleRef.current?.blur(); }
            }}
            rows={2}
            className="mw-drawer-title"
            aria-label="Task title"
          />

          <label className="mw-field">
            <AlignLeft className="w-4 h-4 mw-field-icon" />
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              onBlur={commitNotes}
              rows={3}
              placeholder="Add details"
              className="mw-field-input"
              aria-label="Details"
            />
          </label>

          <label className="mw-field">
            <CalendarDays className="w-4 h-4 mw-field-icon" />
            <input
              type="date"
              value={toDateInput(task.dueDate)}
              onChange={e => onDueDate(task.id, e.target.value || null)}
              className="mw-field-input"
              aria-label="Due date"
            />
            {task.dueDate && (
              <button type="button" className="mw-quiet-btn" onClick={() => onDueDate(task.id, null)}>
                Clear
              </button>
            )}
          </label>

          {/* Attaching a private task to something real, and the way back. This
              is the only control here that changes who else can see the task,
              so it says so rather than being a bare dropdown. */}
          <label className="mw-field">
            <FolderOpen className="w-4 h-4 mw-field-icon" />
            <select
              value={currentParentKey}
              onChange={e => {
                const key = e.target.value;
                onMove(task.id, key ? parentOptions.find(o => o.key === key) ?? null : null);
              }}
              className="mw-field-input"
              aria-label="Event or project"
            >
              {/* Selectable only while the task is still personal. Detaching a
                  task that lives on an event would take it out of everyone
                  else's view of that event, which is not something a dropdown
                  should do quietly. */}
              <option value="" disabled={task.parentKind !== 'personal'}>
                Personal — only you can see this
              </option>
              {!parentIsOffered && currentParentKey && (
                <option value={currentParentKey} disabled>{task.parentName}</option>
              )}
              {parentOptions.map(o => (
                <option key={o.key} value={o.key}>{o.label}</option>
              ))}
            </select>
          </label>

          {task.parentUrl && (
            <button
              type="button"
              className="mw-open-parent"
              onClick={() => router.push(task.parentUrl!)}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open {task.parentName}
            </button>
          )}
        </div>
      </aside>
    </>
  );
}
