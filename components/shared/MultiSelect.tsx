'use client';

import { useRef, useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}

interface MultiSelectProps {
  label: string;
  options: SelectOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
  allLabel: string;
}

export function MultiSelect({ label, options, selected, onChange, allLabel }: MultiSelectProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // An empty selection means "no filter", and so does ticking every box --
  // they return identical results. Only one of them should be able to say so,
  // otherwise the control claims to be filtering ("3 selected", highlighted)
  // while narrowing nothing. Selecting the last option therefore collapses
  // back to the neutral state rather than to a full house.
  const toggle = (value: string) => {
    const next = selected.includes(value)
      ? selected.filter(v => v !== value)
      : [...selected, value];
    onChange(next.length === options.length ? [] : next);
  };

  const displayText = selected.length === 0
    ? allLabel
    : selected.length === 1
      ? (options.find(o => o.value === selected[0])?.label ?? selected[0])
      : `${selected.length} selected`;

  const isActive = selected.length > 0;

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <div className="section-label mb-1">{label}</div>
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          height: 28,
          padding: '0 8px',
          border: `1px solid ${isActive ? '#6366f1' : '#e5e7eb'}`,
          borderRadius: 6,
          fontSize: 12,
          color: isActive ? '#4f46e5' : '#374151',
          backgroundColor: isActive ? '#eef2ff' : '#ffffff',
          display: 'inline-flex',
          alignItems: 'center',
          gap: 4,
          cursor: 'pointer',
          outline: 'none',
          minWidth: 120,
          fontWeight: isActive ? 500 : 400,
        }}
      >
        <span style={{ flex: 1, textAlign: 'left', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {displayText}
        </span>
        <ChevronDown className="w-3 h-3 opacity-40 flex-shrink-0" />
      </button>
      {open && (
        <div style={{
          position: 'absolute',
          top: 'calc(100% + 4px)',
          left: 0,
          zIndex: 50,
          backgroundColor: '#ffffff',
          border: '1px solid #e5e7eb',
          borderRadius: 8,
          boxShadow: '0 4px 16px rgba(0,0,0,0.08)',
          minWidth: 160,
          padding: '4px 0',
          maxHeight: 240,
          overflowY: 'auto',
        }}>
          {options.map(opt => (
            <label
              key={opt.value}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '6px 12px',
                fontSize: 12,
                color: '#374151',
                cursor: 'pointer',
                backgroundColor: selected.includes(opt.value) ? '#f5f3ff' : 'transparent',
              }}
              className="hover:bg-gray-50"
            >
              <input
                type="checkbox"
                // Neutral shows nothing ticked, not everything. Both would be
                // truthful, but "all ticked" makes the first click read as
                // "remove this one" when the code can only mean "keep only
                // this one" -- and this control is also used for lists of forty
                // people, where narrowing from all-but-one is not the gesture
                // anybody wants.
                checked={selected.includes(opt.value)}
                onChange={() => toggle(opt.value)}
                onClick={(e) => e.stopPropagation()}
                className="w-3.5 h-3.5 rounded"
              />
              {opt.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
