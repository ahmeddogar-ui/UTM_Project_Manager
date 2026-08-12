'use client';

import { Status } from '@/lib/store';

interface StatusPillProps {
  status: Status;
  onClick?: () => void;
  editable?: boolean;
}

const statusStyles: Record<Status, { bg: string; color: string }> = {
  'Not started': { bg: '#f3f4f6', color: '#374151' },
  'In progress': { bg: '#fff7ed', color: '#c2410c' },
  'Done':        { bg: '#f0fdf4', color: '#166534' },
  'Blocked':     { bg: '#fef2f2', color: '#991b1b' },
  'N/A':         { bg: '#f9fafb', color: '#9ca3af' },
};

// `status` is typed as Status, but the column is plain text with no CHECK
// constraint and PostgREST accepts arbitrary values from anyone who can update
// the row. An unmapped value used to make `style` undefined and throw on
// `style.bg`, which took out the whole surrounding error boundary -- one bad
// row blanked /my-tasks and /my-work for everyone who could see it.
const UNKNOWN_STATUS = { bg: '#f9fafb', color: '#9ca3af' };

export function StatusPill({ status, onClick, editable = false }: StatusPillProps) {
  const style = statusStyles[status] ?? UNKNOWN_STATUS;
  return (
    <span
      onClick={editable ? onClick : undefined}
      className={editable ? 'cursor-pointer' : ''}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '2px 8px',
        borderRadius: 4,
        fontSize: 11,
        fontWeight: 500,
        whiteSpace: 'nowrap',
        backgroundColor: style.bg,
        color: style.color,
        border: status === 'N/A' ? '1px solid #e5e7eb' : undefined,
        transition: 'opacity 0.1s',
      }}
    >
      {status}
    </span>
  );
}

export const STATUS_OPTIONS: Status[] = ['Not started', 'In progress', 'Done', 'Blocked', 'N/A'];
