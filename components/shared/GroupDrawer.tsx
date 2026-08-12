'use client';

import { useState, useEffect } from 'react';
import { useApp, Group, GroupMemberInput } from '@/lib/store';
import { X } from 'lucide-react';

interface GroupDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  group?: Group | null;
  onSave?: () => void;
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

export function GroupDrawer({ isOpen, onClose, group, onSave }: GroupDrawerProps) {
  const { people, addGroup, updateGroup } = useApp();

  const [name, setName] = useState('');
  const [selectedMembers, setSelectedMembers] = useState<GroupMemberInput[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const isEditing = !!group;

  useEffect(() => {
    if (isOpen) {
      setName(group?.name ?? '');
      setSaveError(null);
      const names = group?.members ?? [];
      const ids = group?.memberIds ?? [];
      setSelectedMembers(ids.map((id, i) => ({ id, name: names[i] })));
    }
  }, [isOpen, group]);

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

  const handleToggleMember = (person: { id: string; name: string }) => {
    setSelectedMembers(prev =>
      prev.some(m => m.id === person.id)
        ? prev.filter(m => m.id !== person.id)
        : [...prev, { name: person.name, id: person.id }]
    );
  };

  // Awaited, and the drawer stays open on failure. Previously this fired the
  // write and closed immediately, so a rejected save looked identical to a
  // successful one until the next reload put the old membership back.
  const handleSave = async () => {
    if (!name.trim()) return;
    setIsSaving(true);
    setSaveError(null);
    const { error } = isEditing && group
      ? await updateGroup(group.id, name.trim(), selectedMembers)
      : await addGroup(name.trim(), selectedMembers);
    setIsSaving(false);
    if (error) {
      setSaveError(error);
      return;
    }
    onSave?.();
    onClose();
  };

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <div className="drawer-content flex flex-col">
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>
            {isEditing ? 'Edit Group' : 'New Group'}
          </span>
          <button onClick={onClose} className="btn-icon">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label style={labelStyle}>Group Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Events Team"
              style={inputStyle}
              autoFocus
            />
          </div>

          <div>
            <label style={labelStyle}>Members ({selectedMembers.length})</label>
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, padding: '4px', maxHeight: 240, overflowY: 'auto' }}>
              {people.map((person) => {
                const isSelected = selectedMembers.some(m => m.id === person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => handleToggleMember(person)}
                    className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
                    style={{
                      fontSize: 13,
                      color: '#111827',
                      backgroundColor: isSelected ? '#f3f4f6' : 'transparent',
                    }}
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
                    {person.name}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-5 py-4" style={{ borderTop: '1px solid #f3f4f6' }}>
          {saveError && (
            <p style={{ fontSize: 12, color: '#b91c1c', marginBottom: 8 }}>
              Couldn&apos;t save this group: {saveError}
            </p>
          )}
          <button
            onClick={handleSave}
            disabled={!name.trim() || isSaving}
            className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {isSaving ? 'Saving…' : isEditing ? 'Save Changes' : 'Create Group'}
          </button>
        </div>
      </div>
    </>
  );
}
