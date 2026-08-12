'use client';

import { useState, useEffect } from 'react';
import { useApp, Status } from '@/lib/store';
import { X, Plus, Trash2, Search } from 'lucide-react';
import { AvatarInitials } from '@/components/shared/Avatar';

interface NewProjectDrawerProps {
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

export function NewProjectDrawer({ isOpen, onClose, onCreated }: NewProjectDrawerProps) {
  const { people, groups, createProject, addProjectResource, currentUserName } = useApp();

  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [owners, setOwners] = useState<{ id: string; name: string }[]>([]);
  const [currentMilestone, setCurrentMilestone] = useState('');
  const [status, setStatus] = useState<Status>('Not started');
  const [resources, setResources] = useState<{ label: string; url: string }[]>([]);
  const [visGroups, setVisGroups] = useState<{ [key: string]: boolean }>({});
  const [visIndividuals, setVisIndividuals] = useState<{ id: string; name: string; relationship: 'owner' | 'collaborator' }[]>([]);

  // Picker state
  const [collabTab, setCollabTab] = useState<'people' | 'groups'>('people');
  const [peopleSearch, setPeopleSearch] = useState('');
  const [groupSearch, setGroupSearch] = useState('');
  const [ownerSearch, setOwnerSearch] = useState('');

  useEffect(() => {
    if (isOpen) {
      setName(''); setOwners([]); setCurrentMilestone(''); setStatus('Not started');
      setResources([]); setVisIndividuals([]);
      setPeopleSearch(''); setGroupSearch(''); setOwnerSearch('');
      setCollabTab('people');
      setSaving(false);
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
    const id = await createProject({
      name: name.trim(), owners: owners.map(o => o.name), ownerIds: owners.map(o => o.id), currentMilestone, description: '', status,
      visibilityGroups: Object.entries(visGroups).filter(([, v]) => v).map(([k]) => k),
      visibilityIndividuals: visIndividuals,
    });
    for (const r of resources) {
      if (r.url.trim()) await addProjectResource(id, r.label || r.url, r.url);
    }
    onCreated?.(id);
    onClose();
  };

  const togglePersonCollab = (personId: string, personName: string) => {
    setVisIndividuals(prev =>
      prev.some(vi => vi.name === personName)
        ? prev.filter(vi => vi.name !== personName)
        : [...prev, { id: personId, name: personName, relationship: 'collaborator' }]
    );
  };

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
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>New Project</span>
          <button onClick={onClose} className="btn-icon"><X className="w-4 h-4" /></button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label style={labelStyle}>Name</label>
            <input
              type="text" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Project name" style={inputStyle} autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
          </div>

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
                      key={person.id} type="button"
                      onClick={() => setOwners(prev => isSelected ? prev.filter(o => o.id !== person.id) : [...prev, { id: person.id, name: person.name }])}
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

          <div>
            <label style={labelStyle}>Current Milestone</label>
            <input type="text" value={currentMilestone} onChange={(e) => setCurrentMilestone(e.target.value)}
              placeholder="e.g. Phase 1 planning" style={inputStyle} />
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
            <label style={labelStyle}>Resources</label>
            <div className="space-y-2">
              {resources.map((r, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input type="text" value={r.label}
                    onChange={(e) => setResources(prev => prev.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))}
                    placeholder="Label" style={{ ...inputStyle, width: '35%' }} />
                  <input type="text" value={r.url}
                    onChange={(e) => setResources(prev => prev.map((x, i) => i === idx ? { ...x, url: e.target.value } : x))}
                    placeholder="URL" style={{ ...inputStyle, flex: 1 }} />
                  <button onClick={() => setResources(prev => prev.filter((_, i) => i !== idx))} className="btn-icon flex-shrink-0">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => setResources(prev => [...prev, { label: '', url: '' }])}
                className="flex items-center gap-1.5 hover:opacity-70 transition-opacity"
                style={{ fontSize: 12, color: '#6b7280' }}>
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
          <button onClick={handleCreate} disabled={!name.trim() || saving}
            className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed">
            {saving ? 'Creating…' : 'Create Project'}
          </button>
        </div>
      </div>
    </>
  );
}
