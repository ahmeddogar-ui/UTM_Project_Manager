'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { X, Trash2, CalendarDays, AlignLeft, FolderOpen, ExternalLink, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { MyTask, toDateInput } from './types';

export interface ParentOption {
  key: string;
  label: string;
  kind: 'event' | 'project' | 'subproject';
  eventType?: 'big' | 'small';
  id: string;
  /** Subprojects only: the project they belong to. A task inside a subproject
   *  carries both ids, and both policies read both. */
  rootProjectId?: string;
  /** Rendered under the name so two subprojects with the same name are told
   *  apart by where they live. */
  hint?: string;
  /** Nesting level, for indentation. 0 is a project. */
  depth?: number;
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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const titleRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setTitle(task?.title ?? '');
    setNotes(task?.notes ?? '');
    setConfirmDelete(false);
    setPickerOpen(false);
    setPickerQuery('');
  }, [task]);

  useEffect(() => {
    if (!task) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [task, onClose]);

  // Matches on the name and on the hint, so "Frosh" finds a subproject whose
  // own name says nothing but whose project does.
  const matches = useMemo(() => {
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return parentOptions.slice(0, 50);
    return parentOptions
      .filter(o => o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q))
      .slice(0, 50);
  }, [parentOptions, pickerQuery]);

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

          {/* Attaching a private task to something real. A search box rather
              than a dropdown: an active union has more events and subprojects
              than anyone can scan in a <select>, and the name you are looking
              for is the one thing you always know.

              Attaching is one-way on purpose -- detaching a task that lives on
              an event would take it out of everyone else's view of that event,
              which is not something a picker should do quietly. */}
          <div className="mw-field">
            <FolderOpen className="w-4 h-4 mw-field-icon" />
            <div className="mw-picker">
              {!pickerOpen ? (
                <button
                  type="button"
                  onClick={() => { setPickerOpen(true); setPickerQuery(''); }}
                  className={`mw-picker-value${task.parentKind === 'personal' ? ' mw-picker-empty' : ''}`}
                >
                  {task.parentKind === 'personal'
                    ? 'Personal — add to an event or project'
                    : task.parentName}
                </button>
              ) : (
                <>
                  <div className="mw-picker-search">
                    <Search className="w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
                    <input
                      autoFocus
                      value={pickerQuery}
                      onChange={e => setPickerQuery(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Escape') { e.preventDefault(); setPickerOpen(false); }
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const first = matches[0];
                          if (first) { onMove(task.id, first); setPickerOpen(false); }
                        }
                      }}
                      placeholder="Search events, projects, subprojects"
                      aria-label="Search for an event or project"
                      className="mw-picker-input"
                    />
                  </div>
                  <div className="mw-picker-list">
                    {matches.length === 0 ? (
                      <p className="mw-picker-none">
                        {parentOptions.length === 0
                          ? 'There is nothing you can add a task to.'
                          : 'Nothing matches that.'}
                      </p>
                    ) : (
                      matches.map(o => (
                        <button
                          key={o.key}
                          type="button"
                          disabled={o.key === currentParentKey}
                          onClick={() => { onMove(task.id, o); setPickerOpen(false); }}
                          className="mw-picker-option"
                        >
                          <span className="mw-picker-label">{o.label}</span>
                          {o.hint && <span className="mw-picker-hint">{o.hint}</span>}
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          </div>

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
