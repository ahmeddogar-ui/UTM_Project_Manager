'use client';

import { Priority } from '@/lib/store';

interface PriorityTagProps {
  priority: Priority;
}

const dotColor: Record<Priority, string> = {
  'High':   '#ef4444',
  'Medium': '#f97316',
  'Low':    '#9ca3af',
};

export function PriorityTag({ priority }: PriorityTagProps) {
  return (
    <span className="inline-flex items-center gap-1.5" style={{ fontSize: 13, color: '#374151' }}>
      <span
        style={{
          width: 6,
          height: 6,
          borderRadius: '50%',
          backgroundColor: dotColor[priority],
          flexShrink: 0,
          display: 'inline-block',
        }}
      />
      {priority}
    </span>
  );
}
