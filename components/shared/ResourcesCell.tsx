'use client';

import { useState, useRef, useEffect } from 'react';
import { useApp, Resource } from '@/lib/store';
import { ExternalLink } from 'lucide-react';

interface ResourcesCellProps {
  eventId: string;
}

export function ResourcesCell({ eventId }: ResourcesCellProps) {
  const { resources } = useApp();
  const eventResources: Resource[] = resources.filter(r => r.eventId === eventId);

  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  if (eventResources.length === 0) {
    return <span style={{ fontSize: 13, color: '#9ca3af' }}>—</span>;
  }

  return (
    <div className="relative inline-block" ref={ref}>
      <button
        onClick={(e) => { e.stopPropagation(); setOpen(!open); }}
        className="hover:underline"
        style={{ fontSize: 13, color: '#3b82f6' }}
      >
        {eventResources.length} file{eventResources.length !== 1 ? 's' : ''}
      </button>

      {open && (
        <div
          className="absolute z-50 left-0 top-full mt-1 rounded-md py-1 min-w-[200px]"
          style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}
        >
          {eventResources.map((r) => (
            <a
              key={r.id}
              href={r.resourceType === 'drive_file' ? (r.driveWebViewLink ?? r.url) : r.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="flex items-center gap-2 px-3 py-2 hover:bg-gray-50 transition-colors"
              style={{ fontSize: 13, color: '#374151' }}
            >
              {r.resourceType === 'drive_file' && r.driveIconUrl ? (
                <img src={r.driveIconUrl} alt="" className="w-3.5 h-3.5 flex-shrink-0" />
              ) : (
                <ExternalLink className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#9ca3af' }} />
              )}
              {r.resourceType === 'drive_file' ? (r.driveFileName ?? r.label) : (r.label || r.url)}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
