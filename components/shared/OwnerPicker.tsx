'use client';

import { useState } from 'react';
import { Users, Search } from 'lucide-react';
import { Person, Group } from '@/lib/store';

interface OwnerPickerProps {
  owner: string | null;
  ownerGroup: string | null;
  onSelectOwner: (name: string | null, id: string | null) => void;
  onSelectGroup: (name: string | null, id: string | null) => void;
  people: Person[];
  groups: Group[];
}

function CheckDot({ active }: { active: boolean }) {
  return (
    <div
      className="w-3.5 h-3.5 rounded flex items-center justify-center flex-shrink-0"
      style={{
        border: active ? '1px solid #111827' : '1px solid #d1d5db',
        backgroundColor: active ? '#111827' : 'transparent',
      }}
    >
      {active && (
        <svg className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
      )}
    </div>
  );
}

export function OwnerPicker({ owner, ownerGroup, onSelectOwner, onSelectGroup, people, groups }: OwnerPickerProps) {
  const noneSelected = owner === null && ownerGroup === null;
  const [search, setSearch] = useState('');

  const query = search.trim().toLowerCase();
  const filteredPeople = people.filter(p => p.name.toLowerCase().includes(query));
  const filteredGroups = groups.filter(g => g.name.toLowerCase().includes(query));

  return (
    <div style={{ border: '1px solid #d1d5db', borderRadius: 6, overflow: 'hidden' }}>
      {/* Search */}
      <div style={{ padding: '6px 6px 4px', borderBottom: '1px solid #f3f4f6' }}>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search people or groups…"
            style={{
              width: '100%', padding: '6px 10px 6px 30px',
              border: '1px solid #d1d5db', borderRadius: 6,
              fontSize: 13, color: '#111827', backgroundColor: '#ffffff', outline: 'none',
            }}
          />
        </div>
      </div>

      <div style={{ padding: '4px', maxHeight: 190, overflowY: 'auto' }}>
        {/* Unassigned */}
        <button
          type="button"
          onClick={() => { onSelectOwner(null, null); onSelectGroup(null, null); }}
          className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
          style={{ fontSize: 13, backgroundColor: noneSelected ? '#f3f4f6' : 'transparent' }}
        >
          <CheckDot active={noneSelected} />
          <span style={{ color: '#9ca3af' }}>Unassigned</span>
        </button>

        {/* Individuals */}
        {filteredPeople.map((person) => {
          const isSelected = owner === person.name;
          return (
            <button
              key={person.id}
              type="button"
              onClick={() => { onSelectOwner(person.name, person.id); onSelectGroup(null, null); }}
              className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
              style={{ fontSize: 13, color: '#111827', backgroundColor: isSelected ? '#f3f4f6' : 'transparent' }}
            >
              <CheckDot active={isSelected} />
              {person.name}
            </button>
          );
        })}

        {/* Group divider — only show if groups match the search */}
        {filteredGroups.length > 0 && (
          <>
            <div style={{ borderTop: '1px solid #f3f4f6', margin: '4px 0', paddingTop: 4 }}>
              <div style={{ fontSize: 10, color: '#9ca3af', padding: '2px 8px 4px', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                Or assign to a group
              </div>
            </div>
            {filteredGroups.map((group) => {
              const isSelected = ownerGroup === group.name;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => { onSelectGroup(group.name, group.id); onSelectOwner(null, null); }}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
                  style={{ fontSize: 13, color: '#374151', backgroundColor: isSelected ? '#f3f4f6' : 'transparent' }}
                >
                  <CheckDot active={isSelected} />
                  <Users className="w-3.5 h-3.5" style={{ color: '#6b7280' }} />
                  {group.name}
                </button>
              );
            })}
          </>
        )}

        {filteredPeople.length === 0 && filteredGroups.length === 0 && (
          <div style={{ padding: '8px 10px', fontSize: 12, color: '#9ca3af' }}>No matches found</div>
        )}
      </div>
    </div>
  );
}
