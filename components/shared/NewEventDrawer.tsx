'use client';

import { useState, useEffect } from 'react';
import { useApp, Status, Priority } from '@/lib/store';
import { X, Plus, Trash2, Search } from 'lucide-react';
import { AvatarInitials } from '@/components/shared/Avatar';

interface NewEventDrawerProps {
  eventType: 'big' | 'small';
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (id: string) => void;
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

const collabHeaderStyle = {
  display: 'block',
  fontSize: 11,
  fontWeight: 700,
  color: '#374151',
  marginBottom: 8,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.04em',
};

interface ResourceRow {
  label: string;
  url: string;
}

export function NewEventDrawer({ eventType, isOpen, onClose, onCreated }: NewEventDrawerProps) {
  const { people, groups, createSmallEvent, createBigEvent, addResource, currentUserName } = useApp();

  const [name, setName] = useState('');
  const [priority, setPriority] = useState<Priority>('Medium');
  const [owners, setOwners] = useState<{ id: string; name: string }[]>([]);
  const [status, setStatus] = useState<Status>('Not started');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Visibility / collaborators
  const [visGroups, setVisGroups] = useState<{ [key: string]: boolean }>({});
  const [visIndividuals, setVisIndividuals] = useState<{ id: string; name: string; relationship: 'owner' | 'collaborator' }[]>([]);

  // Picker state
  const [collabTab, setCollabTab] = useState<'people' | 'groups'>('people');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [ownerSearch, setOwnerSearch] = useState('');

  // Resources
  const [resources, setResources] = useState<ResourceRow[]>([]);

  useEffect(() => {
    if (isOpen) {
      setName(''); setPriority('Medium'); setOwners([]);
      setStatus('Not started'); setStartDate(''); setEndDate('');
      setStartTime(''); setEndTime('');
      setResources([]);
      setVisIndividuals([]);
      setPeopleSearch(''); setGroupSearch(''); setOwnerSearch('');
      setCollabTab('people');
      setSaving(false);
      setError('');
      setVisGroups({});
    }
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
    if (!name.trim() || saving) return;
    setSaving(true);
    setError('');
    const startDateVal = startDate || null;
    const endDateVal = endDate || null;

    const ownerNames = owners.map(o => o.name);
    const ownerIds = owners.map(o => o.id);

    // createSmallEvent/createBigEvent throw if the row could not be created, so a
    // failure lands here rather than silently leaving a phantom event on screen.
    // The catch keeps the drawer open with the input intact so the user can retry,
    // and the finally guarantees the button un-sticks either way.
    try {
      if (eventType === 'small') {
        const newId = await createSmallEvent({
          name: name.trim(), priority, owners: ownerNames, ownerIds, status,
          startDate: startDateVal, endDate: endDateVal,
          startTime: startTime || null, endTime: endTime || null,
          visibilityGroups: Object.entries(visGroups).filter(([, v]) => v).map(([k]) => k),
          visibilityIndividuals: visIndividuals,
        });
        for (const r of resources) {
          if (r.url.trim()) await addResource(newId, 'small', r.label || r.url, r.url);
        }
        onCreated?.(newId);
      } else {
        const newId = await createBigEvent({
          name: name.trim(), priority, owners: ownerNames, ownerIds, status,
          startDate: startDateVal, endDate: endDateVal,
          startTime: startTime || null, endTime: endTime || null,
          visibilityGroups: Object.entries(visGroups).filter(([, v]) => v).map(([k]) => k),
          visibilityIndividuals: visIndividuals,
        });
        for (const r of resources) {
          if (r.url.trim()) await addResource(newId, 'big', r.label || r.url, r.url);
        }
        onCreated?.(newId);
      }
      onClose();
    } catch (err) {
      console.error('[NewEventDrawer] create failed:', err);
      setError('Couldn’t create the event. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleOwner = (personId: string, personName: string) => {
    setOwners(prev =>
      prev.some(o => o.id === personId)
        ? prev.filter(o => o.id !== personId)
        : [...prev, { id: personId, name: personName }]
    );
  };

  const togglePersonCollab = (personId: string, personName: string) => {
    setVisIndividuals(prev =>
      prev.some(vi => vi.name === personName)
        ? prev.filter(vi => vi.name !== personName)
        : [...prev, { id: personId, name: personName, relationship: 'collaborator' }]
    );
  };

  const handleAddResource = () => setResources(prev => [...prev, { label: '', url: '' }]);
  const handleResourceChange = (idx: number, field: 'label' | 'url', value: string) => {
    setResources(prev => prev.map((r, i) => i === idx ? { ...r, [field]: value } : r));
  };
  const handleRemoveResource = (idx: number) => setResources(prev => prev.filter((_, i) => i !== idx));

  const filteredPeopleList = people.filter(p =>
    p.name !== currentUserName &&
    p.name.toLowerCase().includes(peopleSearch.toLowerCase())
  );

  const filteredGroupsList = groups.filter(g =>
    g.name.toLowerCase().includes(groupSearch.toLowerCase())
  );

  const filteredOwnersList = people.filter(p =>
    p.name.toLowerCase().includes(ownerSearch.trim().toLowerCase())
  );

  const selectedGroupCount = Object.values(visGroups).filter(Boolean).length;

  const selectStyle = { ...inputStyle } as const;

  const tabBtnStyle = (active: boolean) => ({
    flex: 1,
    padding: '7px 0',
    fontSize: 12,
    fontWeight: active ? 600 : 400,
    color: active ? '#111827' : '#9ca3af',
    background: active ? '#ffffff' : '#f9fafb',
    border: 'none',
    borderBottom: active ? '2px solid #111827' : '1px solid #e5e7eb',
    cursor: 'pointer' as const,
  });

  const checkboxStyle = (checked: boolean) => ({
    width: 14, height: 14, borderRadius: 3, flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    border: checked ? '1px solid #111827' : '1px solid #d1d5db',
    backgroundColor: checked ? '#111827' : 'transparent',
  });

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <div className="drawer-content flex flex-col">
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>
            New {eventType === 'big' ? 'Big Event' : 'Small Event'}
          </span>
          <button onClick={onClose} className="btn-icon">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Name */}
          <div>
            <label style={labelStyle}>Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Event name"
              style={inputStyle}
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
          </div>

          {/* Priority */}
          <div>
            <label style={labelStyle}>Priority</label>
            <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)} style={selectStyle}>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>

          {/* Owner(s) */}
          <div>
            <label style={labelStyle}>Owners</label>
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, overflow: 'hidden' }}>
              <div style={{ padding: '6px 6px 4px', borderBottom: '1px solid #f3f4f6' }}>
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
                  <input
                    type="text"
                    value={ownerSearch}
                    onChange={(e) => setOwnerSearch(e.target.value)}
                    placeholder="Search people…"
                    style={{ ...inputStyle, paddingLeft: 30 }}
                  />
                </div>
              </div>
              <div style={{ padding: '4px', maxHeight: 160, overflowY: 'auto' }}>
                {filteredOwnersList.length === 0 ? (
                  <div style={{ padding: '8px 10px', fontSize: 12, color: '#9ca3af' }}>No people found</div>
                ) : filteredOwnersList.map((person) => {
                  const isSelected = owners.some(o => o.id === person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => handleToggleOwner(person.id, person.name)}
                      className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
                      style={{ fontSize: 13, color: '#111827', backgroundColor: isSelected ? '#f3f4f6' : 'transparent' }}
                    >
                      <div style={checkboxStyle(isSelected)}>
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

          {/* Status */}
          <div>
            <label style={labelStyle}>Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)} style={selectStyle}>
              <option value="Not started">Not started</option>
              <option value="In progress">In progress</option>
              <option value="Done">Done</option>
              <option value="Blocked">Blocked</option>
            </select>
          </div>

          {/* Dates & Times */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label style={labelStyle}>Start Date</label>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>End Date</label>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Start Time</label>
              <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>End Time</label>
              <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} style={inputStyle} />
            </div>
          </div>

          {/* Resources */}
          <div>
            <label style={labelStyle}>Resources</label>
            <div className="space-y-2">
              {resources.map((r, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={r.label}
                    onChange={(e) => handleResourceChange(idx, 'label', e.target.value)}
                    placeholder="Label"
                    style={{ ...inputStyle, width: '35%' }}
                  />
                  <input
                    type="text"
                    value={r.url}
                    onChange={(e) => handleResourceChange(idx, 'url', e.target.value)}
                    placeholder="URL"
                    style={{ ...inputStyle, flex: 1 }}
                  />
                  <button onClick={() => handleRemoveResource(idx)} className="btn-icon flex-shrink-0">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={handleAddResource}
                className="flex items-center gap-1.5 hover:opacity-70 transition-opacity"
                style={{ fontSize: 12, color: '#6b7280' }}
              >
                <Plus className="w-3.5 h-3.5" />
                Add resource
              </button>
            </div>
          </div>

          {/* Collaborators */}
          <div>
            <span style={collabHeaderStyle}>Collaborators</span>

            {/* Tabbed picker */}
            <div style={{ border: '1px solid #d1d5db', borderRadius: 6, overflow: 'hidden', marginBottom: 10 }}>
              {/* Tab bar */}
              <div style={{ display: 'flex' }}>
                <button type="button" onClick={() => setCollabTab('people')} style={tabBtnStyle(collabTab === 'people')}>
                  People{visIndividuals.length > 0 ? ` (${visIndividuals.length})` : ''}
                </button>
                <button type="button" onClick={() => setCollabTab('groups')} style={tabBtnStyle(collabTab === 'groups')}>
                  Groups{selectedGroupCount > 0 ? ` (${selectedGroupCount})` : ''}
                </button>
              </div>

              {/* Search */}
              <div style={{ padding: '6px 6px 4px', borderBottom: '1px solid #f3f4f6' }}>
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
                  <input
                    type="text"
                    value={collabTab === 'people' ? peopleSearch : groupSearch}
                    onChange={(e) => collabTab === 'people' ? setPeopleSearch(e.target.value) : setGroupSearch(e.target.value)}
                    placeholder={collabTab === 'people' ? 'Search people…' : 'Search groups…'}
                    style={{ ...inputStyle, paddingLeft: 30 }}
                  />
                </div>
              </div>

              {/* Scrollable list */}
              <div style={{ maxHeight: 152, overflowY: 'auto' }}>
                {collabTab === 'people' ? (
                  filteredPeopleList.length === 0 ? (
                    <div style={{ padding: '10px 12px', fontSize: 12, color: '#9ca3af' }}>No people found</div>
                  ) : filteredPeopleList.map(person => {
                    const isSelected = visIndividuals.some(vi => vi.name === person.name);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => togglePersonCollab(person.id, person.name)}
                        className="w-full text-left flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 transition-colors"
                        style={{ backgroundColor: isSelected ? '#f3f4f6' : '#ffffff' }}
                      >
                        <div style={checkboxStyle(isSelected)}>
                          {isSelected && (
                            <svg className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <AvatarInitials name={person.name} size="xs" />
                        <span style={{ fontSize: 13, color: '#374151' }}>{person.name}</span>
                      </button>
                    );
                  })
                ) : (
                  filteredGroupsList.length === 0 ? (
                    <div style={{ padding: '10px 12px', fontSize: 12, color: '#9ca3af' }}>No groups found</div>
                  ) : filteredGroupsList.map(group => {
                    const isSelected = visGroups[group.id] ?? false;
                    return (
                      <button
                        key={group.id}
                        type="button"
                        onClick={() => setVisGroups(prev => ({ ...prev, [group.id]: !isSelected }))}
                        className="w-full text-left flex items-center gap-2 px-3 py-1.5 hover:bg-gray-50 transition-colors"
                        style={{ backgroundColor: isSelected ? '#f3f4f6' : '#ffffff' }}
                      >
                        <div style={checkboxStyle(isSelected)}>
                          {isSelected && (
                            <svg className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                        </div>
                        <span style={{ fontSize: 13, color: '#374151', flex: 1 }}>{group.name}</span>
                        <span style={{ fontSize: 11, color: '#9ca3af' }}>
                          {group.members.length} member{group.members.length !== 1 ? 's' : ''}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Combined selected list */}
            {(visIndividuals.length > 0 || selectedGroupCount > 0) && (
              <div className="space-y-1">
                {visIndividuals.map(vi => (
                  <div
                    key={vi.name}
                    className="flex items-center gap-2 rounded-md px-3 py-2"
                    style={{ border: '1px solid #e5e7eb', backgroundColor: '#f9fafb' }}
                  >
                    <AvatarInitials name={vi.name} size="xs" />
                    <span style={{ fontSize: 13, color: '#374151', flex: 1 }}>{vi.name}</span>
                    <select
                      value={vi.relationship}
                      onChange={(e) => setVisIndividuals(prev =>
                        prev.map(v => v.name === vi.name ? { ...v, relationship: e.target.value as 'owner' | 'collaborator' } : v)
                      )}
                      style={{ fontSize: 11, color: '#6b7280', border: '1px solid #d1d5db', borderRadius: 4, padding: '2px 4px', backgroundColor: '#ffffff', outline: 'none' }}
                    >
                      <option value="collaborator">Collaborator</option>
                      <option value="owner">Owner</option>
                    </select>
                    <button
                      onClick={() => togglePersonCollab(vi.id, vi.name)}
                      style={{ color: '#9ca3af', display: 'flex', alignItems: 'center' }}
                      className="hover:opacity-70 transition-opacity"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                {groups.filter(g => visGroups[g.id]).map(group => (
                  <div
                    key={group.id}
                    className="flex items-center gap-2 rounded-md px-3 py-2"
                    style={{ border: '1px solid #e5e7eb', backgroundColor: '#f9fafb' }}
                  >
                    <span style={{ fontSize: 13, color: '#374151', flex: 1 }}>{group.name}</span>
                    <span style={{ fontSize: 11, color: '#9ca3af' }}>
                      {group.members.length} member{group.members.length !== 1 ? 's' : ''}
                    </span>
                    <span style={{ fontSize: 10, color: '#9ca3af', border: '1px solid #e5e7eb', borderRadius: 4, padding: '1px 6px', backgroundColor: '#ffffff', flexShrink: 0 }}>
                      Collaborator
                    </span>
                    <button
                      onClick={() => setVisGroups(prev => ({ ...prev, [group.id]: false }))}
                      style={{ color: '#9ca3af', display: 'flex', alignItems: 'center' }}
                      className="hover:opacity-70 transition-opacity"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-4" style={{ borderTop: '1px solid #f3f4f6' }}>
          {error && (
            <p style={{ fontSize: 12, color: '#dc2626', marginBottom: 8 }}>{error}</p>
          )}
          <button
            onClick={handleCreate}
            disabled={!name.trim() || saving}
            className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {saving ? 'Creating…' : 'Create Event'}
          </button>
        </div>
      </div>
    </>
  );
}
