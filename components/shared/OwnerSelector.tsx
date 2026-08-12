'use client';

import { useState, useRef, useEffect } from 'react';
import { useApp } from '@/lib/store';
import { AvatarInitials } from './Avatar';

interface OwnerSelectorProps {
  owner: string | null;
  onChange: (owner: string | null) => void;
}

export function OwnerSelector({ owner, onChange }: OwnerSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { people } = useApp();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (newOwner: string | null) => {
    onChange(newOwner);
    setIsOpen(false);
  };

  return (
    <div ref={ref} className="relative inline-block">
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2 hover:bg-gray-100 rounded px-1 py-0.5 -mx-1"
      >
        {owner ? (
          <>
            <AvatarInitials name={owner} />
            <span className="text-xs" style={{ color: '#18181B' }}>{owner}</span>
          </>
        ) : (
          <span className="text-xs" style={{ color: '#71717A' }}>Unassigned</span>
        )}
      </button>
      {isOpen && (
        <div className="absolute z-50 mt-1 bg-white border rounded-md shadow-lg py-1 min-w-[180px]" style={{ borderColor: '#E5E5E5' }}>
          <button
            onClick={() => handleSelect(null)}
            className="w-full text-left px-3 py-1.5 hover:bg-gray-50 text-xs"
            style={{ color: '#71717A' }}
          >
            Unassigned
          </button>
          {people.map((person) => (
            <button
              key={person.id}
              onClick={() => handleSelect(person.name)}
              className="w-full text-left px-3 py-1.5 hover:bg-gray-50 flex items-center gap-2"
            >
              <AvatarInitials name={person.name} />
              <span className="text-xs" style={{ color: '#18181B' }}>{person.name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
