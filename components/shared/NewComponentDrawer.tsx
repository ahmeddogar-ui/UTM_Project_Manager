'use client';

import { useState, useEffect } from 'react';
import { useApp, Status } from '@/lib/store';
import { OwnerPicker } from './OwnerPicker';
import { X } from 'lucide-react';

interface NewComponentDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  bigEventId: string;
  eventName: string;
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

export function NewComponentDrawer({ isOpen, onClose, bigEventId, eventName }: NewComponentDrawerProps) {
  const { people, groups, createTask } = useApp();

  const [name, setName] = useState('');
  const [owner, setOwner] = useState<string | null>(null);
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [ownerGroup, setOwnerGroup] = useState<string | null>(null);
  const [ownerGroupId, setOwnerGroupId] = useState<string | null>(null);
  const [due, setDue] = useState('');
  const [status, setStatus] = useState<Status>('Not started');

  useEffect(() => {
    if (isOpen) { setName(''); setOwner(null); setOwnerId(null); setOwnerGroup(null); setOwnerGroupId(null); setDue(''); setStatus('Not started'); }
  }, [isOpen]);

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

  const handleCreate = async () => {
    if (!name.trim()) return;
    await createTask({ eventId: bigEventId, task: name.trim(), owner, ownerId, ownerGroup, ownerGroupId, dueDate: due || null, status });
    onClose();
  };

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <div className="drawer-content flex flex-col">
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>New Task</span>
          <button onClick={onClose} className="btn-icon"><X className="w-4 h-4" /></button>
        </div>

        <div className="px-5 py-3" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <div style={{ fontSize: 11, color: '#9ca3af', marginBottom: 2 }}>Event</div>
          <div style={{ fontSize: 13, fontWeight: 500, color: '#374151' }}>{eventName}</div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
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
            <input type="date" value={due} onChange={(e) => setDue(e.target.value)} style={inputStyle} />
          </div>
        </div>

        <div className="px-5 py-4" style={{ borderTop: '1px solid #f3f4f6' }}>
          <button
            onClick={handleCreate}
            disabled={!name.trim()}
            className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Create Task
          </button>
        </div>
      </div>
    </>
  );
}
