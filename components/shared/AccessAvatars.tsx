import { AvatarInitials, GroupAvatarInitials } from '@/components/shared/Avatar';

/**
 * One owner/collaborator cell for list rows: individual people and groups shown
 * the same way — as avatars, side by side. A group is just another way to grant
 * access, so it renders as a (visually distinct) group avatar rather than a
 * "2g" count. Both AvatarInitials and GroupAvatarInitials already carry a
 * hover title (the person's name / "Name (group)"), so hovering identifies each.
 *
 * Used by the events list, the projects list, and the subproject rows so all
 * three read identically.
 */
export function AccessAvatars({
  people,
  groups,
  max = 3,
}: {
  people: string[];
  groups: { id: string; name: string }[];
  max?: number;
}) {
  if (people.length === 0 && groups.length === 0) {
    return <span style={{ fontSize: 13, color: '#9ca3af' }}>—</span>;
  }
  const shownPeople = people.slice(0, max);
  const hiddenPeople = people.length - shownPeople.length;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
      {shownPeople.map((name, i) => (
        <AvatarInitials key={`p-${i}-${name}`} name={name} size="sm" />
      ))}
      {hiddenPeople > 0 && (
        <span style={{ fontSize: 11, color: '#6b7280' }}>+{hiddenPeople}</span>
      )}
      {groups.map(g => (
        <GroupAvatarInitials key={`g-${g.id}`} name={g.name} size="sm" />
      ))}
    </div>
  );
}
