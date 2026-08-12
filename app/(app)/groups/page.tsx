'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, isOrgMemberRole, Group, GroupImpact } from '@/lib/store';
import { AvatarInitials, GroupAvatarInitials } from '@/components/shared/Avatar';
import { GroupDrawer } from '@/components/shared/GroupDrawer';
import { Plus, Pencil, Trash2 } from 'lucide-react';

// Shown inside the delete dialog. Deleting a group is not a local act: it
// unassigns whatever the group owns and removes access from everything it
// collaborates on. Listing that beforehand is the difference between a decision
// and a surprise, so the counts are always spelled out as concrete names.
function DeleteImpact({ impact }: { impact: GroupImpact }) {
  const { ownedTasks, ownedEvents, ownedProjects, collaboratorEvents, collaboratorProjects } = impact;
  const total = ownedTasks.length + ownedEvents.length + ownedProjects.length
    + collaboratorEvents.length + collaboratorProjects.length;

  if (total === 0) {
    return (
      <p style={{ fontSize: 12, color: '#9ca3af', marginBottom: 16 }}>
        This group isn&apos;t assigned to anything. Nothing else changes.
      </p>
    );
  }

  const section = (
    label: string,
    items: { id: string; name: string }[],
    consequence: string,
  ) => {
    if (items.length === 0) return null;
    return (
      <div style={{ marginBottom: 10 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: '#374151', marginBottom: 3 }}>
          {items.length} {label}{items.length !== 1 ? 's' : ''} — {consequence}
        </div>
        <ul style={{ fontSize: 12, color: '#6b7280', paddingLeft: 14, listStyleType: 'disc' }}>
          {items.slice(0, 5).map(item => (
            <li key={item.id} className="truncate">{item.name}</li>
          ))}
          {items.length > 5 && <li style={{ listStyle: 'none', marginLeft: -14 }}>+{items.length - 5} more</li>}
        </ul>
      </div>
    );
  };

  return (
    <div
      style={{
        backgroundColor: '#fffbeb',
        border: '1px solid #fde68a',
        borderRadius: 6,
        padding: '10px 12px',
        marginBottom: 14,
      }}
    >
      {/* Ownership first: losing an owner is worse than losing a viewer, and if
          this group is the only owner the entity is left with nobody able to
          edit it. */}
      {section('event', ownedEvents, 'owned by this group — members lose edit access')}
      {section('project', ownedProjects, 'owned by this group — members lose edit access')}
      {section('task', ownedTasks, 'will become unassigned')}
      {section('event', collaboratorEvents, 'members lose access')}
      {section('project', collaboratorProjects, 'members lose access')}
      <p style={{ fontSize: 11, color: '#92400e', marginTop: 2 }}>
        Members keep any access they were given individually.
      </p>
    </div>
  );
}

export default function GroupsPage() {
  const router = useRouter();
  const { groups, currentUserRole, deleteGroup, getGroupImpact, canDeleteEntity } = useApp();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Group | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<{ id: string; name: string; impact: GroupImpact } | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Gated on org membership, not admin: the RLS policies for groups and
  // group_members are is_org_member(), so an admin-only page left everyone else
  // with database permission they had no way to reach. Volunteers are the one
  // tier genuinely excluded — groups_insert refuses them.
  if (!isOrgMemberRole(currentUserRole)) {
    return (
      <div className="p-8">
        <p style={{ fontSize: 13, color: '#9ca3af' }}>You don&apos;t have permission to manage groups.</p>
        <button onClick={() => router.push('/big-events')} className="btn-secondary mt-4">Go to Big Events</button>
      </div>
    );
  }

  const handleEdit = (group: Group) => {
    setEditingGroup(group);
    setIsDrawerOpen(true);
  };

  const handleNew = () => {
    setEditingGroup(null);
    setIsDrawerOpen(true);
  };

  const handleCloseDrawer = () => {
    setIsDrawerOpen(false);
    setEditingGroup(null);
  };

  const handleAskDelete = (group: Group) => {
    setDeleteError(null);
    setDeletingGroup({ id: group.id, name: group.name, impact: getGroupImpact(group.id) });
  };

  const handleDelete = async () => {
    if (!deletingGroup) return;
    setIsDeleting(true);
    const { error } = await deleteGroup(deletingGroup.id);
    setIsDeleting(false);
    if (error) {
      setDeleteError(error);
      return;
    }
    setDeletingGroup(null);
  };

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="page-title">Groups</h1>
            <p className="page-subtitle">Manage team groups and event permissions</p>
          </div>
          <button onClick={handleNew} className="btn-primary flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            New Group
          </button>
        </div>

        {groups.length === 0 ? (
          <div className="text-center py-16" style={{ borderTop: '1px solid #f3f4f6' }}>
            <p style={{ fontSize: 13, color: '#9ca3af' }}>No groups yet. Create your first group to get started.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {groups.map((group) => (
              <div
                key={group.id}
                style={{ backgroundColor: '#ffffff', border: '1px solid #e5e7eb', borderRadius: 8, padding: 16 }}
              >
                <div className="flex items-start justify-between mb-3">
                  <div className="flex items-center gap-2.5">
                    <GroupAvatarInitials name={group.name} size="md" />
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>{group.name}</div>
                      <div style={{ fontSize: 11, color: '#9ca3af', marginTop: 1 }}>
                        {group.members.length} member{group.members.length !== 1 ? 's' : ''}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5">
                    <button onClick={() => handleEdit(group)} className="btn-icon" title="Edit group">
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {/* Renaming a group and adding members are edits, open to
                        associates. Destroying one is not — groups_delete is
                        is_editor() since 20260811000001. */}
                    {canDeleteEntity() && (
                      <button
                        onClick={() => handleAskDelete(group)}
                        className="btn-icon"
                        title="Delete group"
                        style={{ color: '#9ca3af' }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1 mb-3">
                  {group.members.map((member, idx) => (
                    <AvatarInitials key={idx} name={member} size="sm" />
                  ))}
                </div>

                <div style={{ paddingTop: 10, borderTop: '1px solid #f3f4f6' }}>
                  <p style={{ fontSize: 11, color: '#9ca3af' }} className="truncate">
                    {group.members.slice(0, 4).join(', ')}
                    {group.members.length > 4 && ` +${group.members.length - 4} more`}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-8 p-4 rounded-md" style={{ backgroundColor: '#f9fafb', border: '1px solid #e5e7eb' }}>
          <div style={{ fontSize: 12, fontWeight: 500, color: '#374151', marginBottom: 4 }}>Managing Event Permissions</div>
          <p style={{ fontSize: 12, color: '#6b7280' }}>
            To control which groups can see specific events, go to Big Events or Small Events and click the lock icon on any row.
          </p>
        </div>
      </div>

      <GroupDrawer isOpen={isDrawerOpen} onClose={handleCloseDrawer} group={editingGroup} />

      {deletingGroup && (
        <>
          <div className="drawer-overlay" onClick={() => !isDeleting && setDeletingGroup(null)} />
          <div
            className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-50 bg-white rounded-lg p-5 w-[400px] max-h-[80vh] overflow-y-auto"
            style={{ border: '1px solid #e5e7eb', boxShadow: '0 8px 24px rgba(0,0,0,0.10)' }}
          >
            <div style={{ fontSize: 13, fontWeight: 600, color: '#111827', marginBottom: 6 }}>Delete Group</div>
            <p style={{ fontSize: 13, color: '#6b7280', marginBottom: 14 }}>
              Delete &quot;{deletingGroup.name}&quot;? This cannot be undone.
            </p>

            <DeleteImpact impact={deletingGroup.impact} />

            {deleteError && (
              <p style={{ fontSize: 12, color: '#b91c1c', marginBottom: 12 }}>
                Couldn&apos;t delete this group: {deleteError}
              </p>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => setDeletingGroup(null)}
                disabled={isDeleting}
                className="btn-secondary flex-1 disabled:opacity-40"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={isDeleting}
                className="flex-1 rounded-md font-medium transition-colors disabled:opacity-40"
                style={{ fontSize: 13, padding: '6px 12px', backgroundColor: '#ef4444', color: '#ffffff' }}
              >
                {isDeleting ? 'Deleting…' : 'Delete'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
