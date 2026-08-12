'use client';

import { useState, useEffect } from 'react';
import { useApp, Status } from '@/lib/store';
import { OwnerPicker } from './OwnerPicker';
import { X } from 'lucide-react';

interface NewTaskDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  defaultEventId?: string;
  hideEventPicker?: boolean;
  /** Present when creating a task inside a project or subproject rather than an
   *  event. Replaces the event picker with a fixed project context, so project
   *  tasks now use this one drawer instead of the parallel copy that used to
   *  live in the project page (BUG-016). */
  projectContext?: { rootProjectId: string; parentItemId: string | null };
  /** Let a project page refetch after a task is created. */
  onCreated?: () => void;
}

const inputStyle = {
  width: '100%',
  padding: '7px 10px',
  border: '1px solid #d1d5db',
  borderRadius: 6,
  fontSize: 13,
  color: '#111827',
  backgroundColor: '#ffffff',
  outline: 'none',
} as const;

const labelStyle = {
  display: 'block',
  fontSize: 11,
  fontWeight: 500,
  color: '#9ca3af',
  marginBottom: 5,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.04em',
};

export function NewTaskDrawer({ isOpen, onClose, defaultEventId, hideEventPicker, projectContext, onCreated }: NewTaskDrawerProps) {
  const { smallEvents, bigEvents, people, groups, createTask, getVisibleEventIds } = useApp();

  // In project mode the parent is a project/subproject, so there is no event to
  // pick and the event <select> is not rendered at all.
  const isProjectMode = !!projectContext;
  const showEventPicker = !isProjectMode && !hideEventPicker;

  const visibleEventIds = getVisibleEventIds();

  const allEvents = [
    ...smallEvents.filter(e => visibleEventIds.includes(e.id)).map(e => ({ id: e.id, name: e.name })),
    ...bigEvents.filter(e => visibleEventIds.includes(e.id)).map(e => ({ id: e.id, name: e.name })),
  ].sort((a, b) => a.name.localeCompare(b.name));

  const [eventId, setEventId] = useState('');
  const [name, setName] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [ownerGroup, setOwnerGroup] = useState<string | null>(null);
  const [ownerGroupId, setOwnerGroupId] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('Not started');
  const [dueDate, setDueDate] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setEventId(defaultEventId || (allEvents[0]?.id ?? ''));
      setName('');
      setOwner(null);
      setOwnerId(null);
      setOwnerGroup(null);
      setOwnerGroupId(null);
      setStatus('Not started');
      setDueDate('');
      setSaving(false);
    }
  }, [isOpen, defaultEventId]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.removeEventListener('keydown', handleEscape);
      document.body.style.overflow = '';
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const canCreate = name.trim() !== '' && (isProjectMode || eventId !== '');

  // The `saving` re-entry guard is what stops a double-click (or a second Enter
  // press) creating two tasks: both the button and the Enter handler call this,
  // and each call generates a fresh id and inserts, so without the guard a fast
  // double action produced two rows. The finally clears it even if the insert
  // path throws, so the button never sticks.
  const handleCreate = async () => {
    if (!canCreate || saving) return;
    setSaving(true);
    try {
      if (projectContext) {
        await createTask({
          projectId: projectContext.rootProjectId,
          parentProjectItemId: projectContext.parentItemId,
          task: name.trim(), owner, ownerId, ownerGroup, ownerGroupId,
          status, dueDate: dueDate || null,
        });
      } else {
        await createTask({ eventId, task: name.trim(), owner, ownerId, ownerGroup, ownerGroupId, status, dueDate: dueDate || null });
      }
      onCreated?.();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <div className="drawer-content flex flex-col">
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>New Task</span>
          <button onClick={onClose} className="btn-icon"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {showEventPicker && (
            <div>
              <label style={labelStyle}>Event</label>
              <select value={eventId} onChange={(e) => setEventId(e.target.value)} style={inputStyle}>
                {allEvents.length === 0 && <option value="">No events available</option>}
                {allEvents.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </div>
          )}

          <div>
            <label style={labelStyle}>Task Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Describe the task..."
              style={inputStyle}
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
          </div>

          <div>
            <label style={labelStyle}>Owner</label>
            <OwnerPicker
              owner={owner}
              ownerGroup={ownerGroup}
              onSelectOwner={(name, id) => { setOwner(name); setOwnerId(id); }}
              onSelectGroup={(name, id) => { setOwnerGroup(name); setOwnerGroupId(id); }}
              people={people}
              groups={groups}
            />
          </div>

          <div>
            <label style={labelStyle}>Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)} style={inputStyle}>
              <option value="Not started">Not started</option>
              <option value="In progress">In progress</option>
              <option value="Done">Done</option>
              <option value="Blocked">Blocked</option>
            </select>
          </div>

          <div>
            <label style={labelStyle}>Due Date</label>
            <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} style={inputStyle} />
          </div>
        </div>

        <div className="px-5 py-4" style={{ borderTop: '1px solid #f3f4f6' }}>
          <button
            onClick={handleCreate}
            disabled={!canCreate || saving}
            className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Creating…' : 'Create Task'}
          </button>
        </div>
      </div>
    </>
  );
}
