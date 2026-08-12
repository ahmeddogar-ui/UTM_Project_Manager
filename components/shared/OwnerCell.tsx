'use client';

import { Avatar, GroupAvatar } from './Avatar';

interface OwnerCellProps {
  owner: string | null;
  ownerGroup: string | null;
}

// A group owner gets the group chip, not a bare icon plus text, so it sits at
// the same visual weight as a person avatar in the same column while still
// being unmistakably not a person.
export function OwnerCell({ owner, ownerGroup }: OwnerCellProps) {
  if (ownerGroup) return <GroupAvatar name={ownerGroup} />;
  return <Avatar name={owner} />;
}
