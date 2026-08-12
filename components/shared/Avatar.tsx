'use client';

import { Users } from 'lucide-react';
import { useApp } from '@/lib/store';
import { getInitials, getAvatarColor } from '@/lib/avatar';

interface AvatarProps {
  name: string | null;
  size?: 'xs' | 'sm' | 'md';
}

// Groups deliberately do NOT reuse the person treatment. A person is a solid
// vivid square with white initials; a group is a tinted square with a border
// and a Users glyph. Initials are dropped for groups on purpose -- at 20-24px
// two letters read as a human, and the whole point is that a group should never
// be mistaken for one. Colour still comes from getAvatarColor(group.id), so two
// groups stay distinguishable from each other.
const chipSize = (size: 'xs' | 'sm' | 'md') =>
  size === 'xs' ? 'w-5 h-5' : size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';

const glyphSize = (size: 'xs' | 'sm' | 'md') =>
  size === 'xs' ? 'w-2.5 h-2.5' : size === 'sm' ? 'w-3 h-3' : 'w-3.5 h-3.5';

export function Avatar({ name, size = 'sm' }: AvatarProps) {
  const { getPersonByName } = useApp();

  if (!name) {
    return (
      <span className="text-xs" style={{ color: '#71717A' }}>Unassigned</span>
    );
  }

  const person = getPersonByName(name);
  const initials = getInitials(name);
  const color = getAvatarColor(person?.id ?? name);

  const sizeClasses = size === 'xs' ? 'w-5 h-5 text-[9px]' : size === 'sm' ? 'w-6 h-6 text-[10px]' : 'w-7 h-7 text-xs';

  return (
    <div className="flex items-center gap-2">
      <span
        className={`${sizeClasses} rounded flex items-center justify-center text-white font-medium`}
        style={{ backgroundColor: color }}
      >
        {initials}
      </span>
      <span className="text-xs" style={{ color: '#18181B' }}>{name}</span>
    </div>
  );
}

export function AvatarInitials({ name, size = 'sm' }: AvatarProps) {
  const { getPersonByName } = useApp();

  if (!name) {
    return (
      <span
        className={`rounded bg-gray-200 flex items-center justify-center text-gray-400 font-medium ${size === 'sm' ? 'w-6 h-6 text-[10px]' : 'w-7 h-7 text-xs'}`}
      >
        ?
      </span>
    );
  }

  const person = getPersonByName(name);
  const initials = getInitials(name);
  const color = getAvatarColor(person?.id ?? name);

  const sizeClasses = size === 'xs' ? 'w-5 h-5 text-[9px]' : size === 'sm' ? 'w-6 h-6 text-[10px]' : 'w-7 h-7 text-xs';

  return (
    <span
      className={`${sizeClasses} rounded flex items-center justify-center text-white font-medium`}
      style={{ backgroundColor: color }}
      title={name}
    >
      {initials}
    </span>
  );
}

// ── Group equivalents ───────────────────────────────────────────────────────
// GroupAvatarInitials mirrors AvatarInitials (bare chip, for dense rows and
// stacks); GroupAvatar mirrors Avatar (chip + label).

export function GroupAvatarInitials({ name, size = 'sm' }: AvatarProps) {
  if (!name) {
    return (
      <span
        className={`${chipSize(size)} rounded-md bg-gray-100 flex items-center justify-center`}
        style={{ border: '1px solid #e5e7eb' }}
      >
        <Users className={glyphSize(size)} style={{ color: '#9ca3af' }} />
      </span>
    );
  }

  const color = getAvatarColor(name);

  return (
    <span
      className={`${chipSize(size)} rounded-md flex items-center justify-center flex-shrink-0`}
      // 14 hex ≈ 8% alpha -- a tint rather than a fill, so the border reads as
      // the dominant edge and the chip never looks like a filled person avatar.
      style={{ backgroundColor: `${color}14`, border: `1px solid ${color}` }}
      title={`${name} (group)`}
    >
      <Users className={glyphSize(size)} style={{ color }} />
    </span>
  );
}

export function GroupAvatar({ name, size = 'sm' }: AvatarProps) {
  if (!name) {
    return <span className="text-xs" style={{ color: '#71717A' }}>Unassigned</span>;
  }

  return (
    <div className="flex items-center gap-2">
      <GroupAvatarInitials name={name} size={size} />
      <span className="text-xs" style={{ color: '#18181B' }}>{name}</span>
    </div>
  );
}
