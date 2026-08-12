'use client';

import { useState, useRef, useEffect } from 'react';
import { Status } from '@/lib/store';
import { StatusPill, STATUS_OPTIONS } from './StatusPill';

interface StatusSelectorProps {
  status: Status;
  onChange: (status: Status) => void;
  includeNA?: boolean;
}

export function StatusSelector({ status, onChange, includeNA = false }: StatusSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const filteredOptions = includeNA
    ? STATUS_OPTIONS
    : STATUS_OPTIONS.filter(s => s !== 'N/A');

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSelect = (newStatus: Status) => {
    onChange(newStatus);
    setIsOpen(false);
  };

  return (
    <div ref={ref} className="relative inline-block">
      <StatusPill status={status} onClick={() => setIsOpen(!isOpen)} editable />
      {isOpen && (
        <div className="absolute z-50 mt-1 bg-white border rounded-md shadow-lg py-1 min-w-[140px]" style={{ borderColor: '#E5E5E5' }}>
          {filteredOptions.map((option) => (
            <button
              key={option}
              onClick={() => handleSelect(option)}
              className="w-full text-left px-3 py-1.5 hover:bg-gray-50 flex items-center gap-2"
            >
              <StatusPill status={option} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
