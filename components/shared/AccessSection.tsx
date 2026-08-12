'use client';

import { useState, useRef, useEffect } from 'react';
import { X, Plus, Search, ChevronDown } from 'lucide-react';
import { useApp, GroupAccess, AccessPerson } from '@/lib/store';
import { AvatarInitials, GroupAvatarInitials } from '@/components/shared/Avatar';

/**
 * Who can see and edit one event or project, in one place.
 *
 * Replaces PermissionDrawer, which was a lock icon on the list row, gated to
 * admin, and the ONLY way to change groups or collaborators after creation.
 * Everything else about an entity is edited on its detail page, so access
 * lived somewhere nobody looked -- and team leads, who may create groups,
 * could not attach one to anything.
 *
 * People and groups sit in the same two lists because a group is shorthand for
 * adding its members: an owner is an owner whether named individually or
 * reached through a group. Group membership resolves live on every read, so a
 * group added here always means whoever is in it today.
 */

interface AccessSectionProps {
  entityId: string;
  /** 'subproject' arrived with 20260805000001, which gave project_items the
   *  same two roles a project has. Before that a subproject had a bare Owners
   *  picker with no collaborator concept and no way to reach this component. */
  entityKind: 'big' | 'small' | 'project' | 'subproject';
  /** Individually-named owners. Group owners are read from visibility state. */
  owners: string[];
  /** Index-aligned with `owners`. Optional so existing callers keep compiling,
   *  but pass it: without ids, two owners sharing a display name cannot be told
   *  apart and removing one removes both (BUG-004). */
  ownerIds?: (string | null)[];
}

const labelStyle = {
  fontSize: 11,
  fontWeight: 500,
  color: '#9ca3af',
  textTransform: 'uppercase' as const,
  letterSpacing: '0.04em',
};

const chipStyle = {
  backgroundColor: '#f9fafb',
  border: '1px solid #e5e7eb',
};

export function AccessSection({ entityId, entityKind, owners, ownerIds }: AccessSectionProps) {
  const {
    people, groups, eventVisibility, projectVisibility, projectItems, canEditEntity,
    updateBigEvent, updateSmallEvent, updateProject, updateProjectItem,
    updateEventIndividuals, updateProjectIndividuals, updateProjectItemIndividuals,
    setEventGroupAccess, setProjectGroupAccess, setProjectItemGroupAccess,
  } = useApp();

  // Mirrors the write policies exactly. The four access-grant tables
  // (event_individual_access, event_visibility and their project twins) were
  // is_team_lead()-only until 20260716000015; owners may now manage access to
  // what they own, and canEditEntity resolves the same set -- role, individual
  // ownership by id, or ownership held through a group.
  //
  // Keeping this in step with the policy is the whole point: a gate that is
  // looser renders controls whose writes RLS refuses silently, and a gate that
  // is stricter hides capability people actually have.
  const canEdit = canEditEntity(entityKind, entityId);

  const isProject = entityKind === 'project';
  const isSubproject = entityKind === 'subproject';
  /** What to call this thing in the two explanatory lines below the lists. */
  const noun = isSubproject ? 'subproject' : isProject ? 'project' : 'event';
  const item = isSubproject ? projectItems.find(i => i.id === entityId) : undefined;
  const [adding, setAdding] = useState<'owner' | 'collaborator' | null>(null);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Which group's member dropdown is open. A group is either an owner or a
  // collaborator, never both, so the id is unique across the two lists.
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const groupsRef = useRef<HTMLDivElement>(null);

  // Close the member dropdown on any outside click.
  useEffect(() => {
    if (!openGroup) return;
    const onDown = (e: MouseEvent) => {
      if (groupsRef.current && !groupsRef.current.contains(e.target as Node)) setOpenGroup(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openGroup]);

  const vis = isProject
    ? projectVisibility.find(pv => pv.projectId === entityId)
    : eventVisibility.find(ev => ev.eventId === entityId);

  // A subproject keeps both roles, for people and groups alike, in one table
  // (project_item_owners.relationship) rather than in the split
  // individual-access / visibility pair that events and projects use. So its
  // access is read off the item itself instead of a visibility row.
  const groupAccess = (groupId: string): GroupAccess => {
    if (isSubproject) {
      if (item?.ownerGroupIds.includes(groupId)) return 'owner';
      if (item?.collaboratorGroupIds.includes(groupId)) return 'collaborator';
      return 'none';
    }
    return vis?.groups[groupId] ?? 'none';
  };

  const collaborators: AccessPerson[] = isSubproject
    ? (item?.collaborators ?? []).map((name, i) => ({ id: item?.collaboratorIds?.[i] ?? null, name }))
    : vis?.individuals ?? [];

  // Zip the index-aligned owners/ownerIds pair into the same shape as
  // collaborators, so both lists are handled identically below.
  const ownerPeople: AccessPerson[] = owners.map((name, i) => ({ id: ownerIds?.[i] ?? null, name }));

  const ownerGroups = groups.filter(g => groupAccess(g.id) === 'owner');
  const collaboratorGroups = groups.filter(g => groupAccess(g.id) === 'collaborator');

  // The update functions are inconsistent: the group setters return
  // { error }, while updateBigEvent / updateEventIndividuals and friends
  // return void and log internally. Accept both rather than force a signature
  // change across the store.
  const run = async (fn: () => unknown) => {
    setError(null);
    const result = await Promise.resolve(fn() as unknown);
    if (result && typeof result === 'object' && 'error' in result) {
      const message = (result as { error?: string }).error;
      if (message) setError(message);
    }
  };

  // Owners and collaborators are both carried as { id, name } here rather than
  // as bare names.
  //
  // This used to resolve ids with `people.find(p => p.name === n)?.id`, which
  // returns the FIRST person of that name. Production has two "Caroline
  // Gombalova", so that lookup silently picked the wrong one -- adding the
  // second was recorded against the first, and removing either removed both.
  // That was BUG-004, and it could not be fixed in the database alone: by the
  // time the store saw the write, the identity had already been lost here.
  const setOwners = (list: AccessPerson[]) => {
    const names = list.map(p => p.name);
    const ids = list.map(p => p.id ?? '');
    if (entityKind === 'big') return updateBigEvent(entityId, { owners: names, ownerIds: ids });
    if (entityKind === 'small') return updateSmallEvent(entityId, { owners: names, ownerIds: ids });
    if (isSubproject) return updateProjectItem(entityId, { owners: names, ownerIds: ids });
    return updateProject(entityId, { owners: names, ownerIds: ids });
  };

  const setCollaborators = (list: AccessPerson[]) => {
    if (isSubproject) return updateProjectItemIndividuals(entityId, list);
    return isProject
      ? updateProjectIndividuals(entityId, list)
      : updateEventIndividuals(entityId, list);
  };

  /** Identity for comparison: the id, falling back to the name only for legacy
   *  rows written before person_id was populated. */
  const keyOf = (p: AccessPerson) => p.id ?? `name:${p.name}`;

  const setGroup = (groupId: string, access: GroupAccess) => {
    if (isSubproject) return setProjectItemGroupAccess(entityId, groupId, access);
    return isProject
      ? setProjectGroupAccess(entityId, groupId, access)
      : setEventGroupAccess(entityId, groupId, access);
  };

  // A person or group already in either list is not offered again -- the two
  // roles are mutually exclusive, so picking someone twice is never meaningful.
  const query = search.trim().toLowerCase();
  // Keyed by id, so the second of two same-named people is still offered in the
  // picker rather than being hidden as though already added.
  const takenPeople = new Set([...ownerPeople, ...collaborators].map(keyOf));
  const takenGroups = new Set([...ownerGroups, ...collaboratorGroups].map(g => g.id));

  const availablePeople = people.filter(p => !takenPeople.has(p.id) && p.name.toLowerCase().includes(query));
  const availableGroups = groups.filter(g => !takenGroups.has(g.id) && g.name.toLowerCase().includes(query));

  const addTo = async (role: 'owner' | 'collaborator', kind: 'person' | 'group', id: string, name: string) => {
    if (kind === 'group') {
      await run(() => setGroup(id, role));
    } else if (role === 'owner') {
      // `id` comes straight from the person that was clicked, so the right one
      // is recorded even when someone else shares their name.
      await run(() => setOwners([...ownerPeople, { id, name }]));
    } else {
      await run(() => setCollaborators([...collaborators, { id, name }]));
    }
    setAdding(null);
    setSearch('');
  };

  // Removing the last owner leaves an entity only admins and team leads can
  // edit. That is recoverable rather than fatal, so it warns instead of blocking
  // -- there are legitimate reasons to hand something over by clearing it first.
  const ownerCount = owners.length + ownerGroups.length;

  const renderList = (role: 'owner' | 'collaborator') => {
    const rolePeople = role === 'owner' ? ownerPeople : collaborators;
    const roleGroups = role === 'owner' ? ownerGroups : collaboratorGroups;
    const empty = rolePeople.length === 0 && roleGroups.length === 0;

    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {rolePeople.map(person => (
          // Keyed by id so two same-named people render as two distinct chips
          // rather than colliding on a duplicate React key.
          <span key={keyOf(person)} className="flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-full" style={chipStyle}>
            <AvatarInitials name={person.name} size="xs" />
            <span style={{ fontSize: 11.5, color: '#374151' }}>{person.name}</span>
            {canEdit && (
              <button
                // Removes by identity, not by name. Filtering on name removed
                // every person who happened to share it.
                onClick={() => run(() => role === 'owner'
                  ? setOwners(ownerPeople.filter(o => keyOf(o) !== keyOf(person)))
                  : setCollaborators(collaborators.filter(c => keyOf(c) !== keyOf(person))))}
                title={`Remove ${person.name}`}
                style={{ color: '#9ca3af', lineHeight: 0 }}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>
        ))}

        {roleGroups.map(g => (
          // A group is shorthand for the people in it. Clicking the chip opens a
          // dropdown of member names, so who a group grants access to is always
          // one click away — for everyone, not only team leads (group_members is
          // readable by any signed-in member as of 20260720000009).
          <span
            key={g.id}
            className="relative flex items-center gap-1 pl-1 pr-1.5 py-0.5 rounded-full"
            style={chipStyle}
          >
            <button
              type="button"
              onClick={() => setOpenGroup(openGroup === g.id ? null : g.id)}
              className="flex items-center gap-1.5"
              title={`${g.members.length} member${g.members.length === 1 ? '' : 's'} — click to view`}
            >
              <GroupAvatarInitials name={g.name} size="xs" />
              <span style={{ fontSize: 11.5, color: '#374151' }}>{g.name}</span>
              <span style={{ fontSize: 10.5, color: '#9ca3af' }}>{g.members.length}</span>
              <ChevronDown className="w-3 h-3" style={{ color: '#9ca3af' }} />
            </button>

            {openGroup === g.id && (
              <div
                style={{
                  position: 'absolute', top: '100%', left: 0, marginTop: 4, zIndex: 50,
                  minWidth: 160, maxHeight: 220, overflowY: 'auto',
                  background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8,
                  boxShadow: '0 4px 12px rgba(0,0,0,0.08)', padding: 4,
                }}
              >
                <div style={{ fontSize: 10, color: '#9ca3af', padding: '4px 8px 2px', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                  {g.name} · {g.members.length} member{g.members.length === 1 ? '' : 's'}
                </div>
                {g.members.length === 0 ? (
                  <div style={{ padding: '6px 8px', fontSize: 12, color: '#9ca3af' }}>No members</div>
                ) : (
                  g.members.map((m, i) => (
                    <div key={`${m}-${i}`} className="flex items-center gap-2 px-2 py-1.5 rounded" style={{ fontSize: 12.5, color: '#374151' }}>
                      <AvatarInitials name={m} size="xs" />
                      {m}
                    </div>
                  ))
                )}
              </div>
            )}

            {canEdit && (
              <button
                onClick={() => run(() => setGroup(g.id, 'none'))}
                title={`Remove ${g.name}`}
                style={{ color: '#9ca3af', lineHeight: 0 }}
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </span>
        ))}

        {empty && <span style={{ fontSize: 12, color: '#9ca3af' }}>None</span>}

        {canEdit && (
          <button
            onClick={() => { setAdding(adding === role ? null : role); setSearch(''); }}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded-full"
            style={{ fontSize: 11.5, color: '#6b7280', border: '1px dashed #d1d5db' }}
          >
            <Plus className="w-3 h-3" />
            Add
          </button>
        )}
      </div>
    );
  };

  const picker = (role: 'owner' | 'collaborator') => (
    <div className="mt-2" style={{ border: '1px solid #d1d5db', borderRadius: 6, overflow: 'hidden' }}>
      <div style={{ padding: '6px 6px 4px', borderBottom: '1px solid #f3f4f6' }}>
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search people or groups…"
            autoFocus
            style={{
              width: '100%', padding: '6px 10px 6px 30px',
              border: '1px solid #d1d5db', borderRadius: 6,
              fontSize: 13, color: '#111827', backgroundColor: '#fff', outline: 'none',
            }}
          />
        </div>
      </div>
      <div style={{ padding: 4, maxHeight: 200, overflowY: 'auto' }}>
        {availablePeople.map(p => (
          <button
            key={p.id}
            onClick={() => addTo(role, 'person', p.id, p.name)}
            className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded"
            style={{ fontSize: 13, color: '#111827' }}
          >
            <AvatarInitials name={p.name} size="xs" />
            {p.name}
          </button>
        ))}

        {availableGroups.length > 0 && (
          <div style={{ borderTop: '1px solid #f3f4f6', margin: '4px 0', paddingTop: 4 }}>
            <div style={{ fontSize: 10, color: '#9ca3af', padding: '2px 8px 4px', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
              Groups
            </div>
          </div>
        )}
        {availableGroups.map(g => (
          <button
            key={g.id}
            onClick={() => addTo(role, 'group', g.id, g.name)}
            className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded"
            style={{ fontSize: 13, color: '#374151' }}
          >
            <GroupAvatarInitials name={g.name} size="xs" />
            {g.name}
            <span style={{ fontSize: 11, color: '#9ca3af' }}>
              {g.members.length} member{g.members.length !== 1 ? 's' : ''}
            </span>
          </button>
        ))}

        {availablePeople.length === 0 && availableGroups.length === 0 && (
          <div style={{ padding: '8px 10px', fontSize: 12, color: '#9ca3af' }}>No matches</div>
        )}
      </div>
    </div>
  );

  return (
    <div ref={groupsRef}>
      {/* Owners and Collaborators sit side by side (Owners left, Collaborators
          right). The parent detail row is flex-wrap, so on a narrow viewport the
          Collaborators column wraps under Owners rather than overflowing. */}
      <div className="flex flex-wrap items-start gap-8">
        <div>
          <div style={labelStyle} className="mb-1.5">Owners</div>
          {renderList('owner')}
          {adding === 'owner' && picker('owner')}
          {ownerCount === 0 ? (
            <p style={{ fontSize: 11, color: '#b45309', marginTop: 4 }}>
              {isSubproject
                ? 'No owners — only the parent project’s owners, admins and team leads can edit this subproject.'
                : `No owners — only admins and team leads can edit this ${noun}.`}
            </p>
          ) : (
            <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
              Can edit this {noun} and everything under it.
            </p>
          )}
        </div>

        <div>
          <div style={labelStyle} className="mb-1.5">Collaborators</div>
          {renderList('collaborator')}
          {adding === 'collaborator' && picker('collaborator')}
          <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
            {isSubproject
              ? 'See this subproject; edit only what they’re assigned to. Everyone who can see the parent project already sees it.'
              : 'See everything; edit only what they’re assigned to.'}
          </p>
        </div>
      </div>

      {error && (
        <p style={{ fontSize: 12, color: '#b91c1c', marginTop: 6 }}>Couldn&apos;t save that change: {error}</p>
      )}
    </div>
  );
}
