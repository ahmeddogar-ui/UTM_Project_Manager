'use client';

import { useParams, useRouter } from 'next/navigation';
import { useState, useEffect, useMemo } from 'react';
import { useApp, Status, ProjectItem } from '@/lib/store';
import { DrivePickerButton } from '@/components/DrivePickerButton';
import { StatusSelector } from '@/components/shared/StatusSelector';
import { StatusPill } from '@/components/shared/StatusPill';
import { Avatar, GroupAvatarInitials } from '@/components/shared/Avatar';
import { TasksTable, NormalizedTask } from '@/components/shared/TasksTable';
import { NewTaskDrawer } from '@/components/shared/NewTaskDrawer';
import { AccessSection } from '@/components/shared/AccessSection';
import { DeleteEntityDialog } from '@/components/shared/DeleteEntityDialog';
import { MarketingRequests } from '@/components/shared/MarketingRequests';
import { MoveItemDialog } from '@/components/shared/MoveItemDialog';
import { ArrowLeft, Plus, CheckCircle2, Circle, Trash2, FolderOpen, FolderInput, X, ExternalLink, Search } from 'lucide-react';

const inputStyle = {
  width: '100%',
  padding: '7px 10px',
  border: '1px solid #d1d5db',
  borderRadius: 6,
  fontSize: 13,
  color: '#111827',
  backgroundColor: '#ffffff',
  outline: 'none',
} as const;

const labelStyle = {
  display: 'block',
  fontSize: 11,
  fontWeight: 500,
  color: '#9ca3af',
  marginBottom: 5,
  textTransform: 'uppercase' as const,
  letterSpacing: '0.04em',
};

/** The square tick used throughout the creation drawers. */
function Checkbox({ checked }: { checked: boolean }) {
  return (
    <div style={{
      width: 14, height: 14, borderRadius: 3, flexShrink: 0,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      border: checked ? '1px solid #111827' : '1px solid #d1d5db',
      backgroundColor: checked ? '#111827' : 'transparent',
    }}>
      {checked && (
        <svg className="w-2.5 h-2.5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
        </svg>
      )}
    </div>
  );
}

interface NewItemDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  rootProjectId: string;
  parentItemId: string | null;
  onCreated: () => void;
}

// Subproject creation only. Task creation inside a project was folded into the
// shared NewTaskDrawer (BUG-016), so this no longer branches on a type.
//
// Carries the same access fields the New Project drawer does, now that a
// subproject has the same two roles (20260805000001). It previously offered a
// people-only Owners checklist, so a group could only be attached afterwards
// from the detail page and a collaborator could not be named at all.
function NewItemDrawer({ isOpen, onClose, rootProjectId, parentItemId, onCreated }: NewItemDrawerProps) {
  const { people, groups, createProjectItem } = useApp();
  const [name, setName] = useState('');
  const [subprojectOwners, setSubprojectOwners] = useState<{ id: string; name: string }[]>([]);
  const [subprojectCollaborators, setSubprojectCollaborators] = useState<{ id: string; name: string }[]>([]);
  const [ownerGroupIds, setOwnerGroupIds] = useState<string[]>([]);
  const [collaboratorGroupIds, setCollaboratorGroupIds] = useState<string[]>([]);
  const [ownerSearch, setOwnerSearch] = useState('');
  const [collaboratorSearch, setCollaboratorSearch] = useState('');
  const [milestone, setMilestone] = useState('');
  const [status, setStatus] = useState<Status>('Not started');

  useEffect(() => {
    if (isOpen) {
      setName(''); setSubprojectOwners([]); setSubprojectCollaborators([]);
      setOwnerGroupIds([]); setCollaboratorGroupIds([]);
      setOwnerSearch(''); setCollaboratorSearch(''); setMilestone('');
      setStatus('Not started');
    }
  }, [isOpen]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    if (isOpen) {
      document.addEventListener('keydown', handleEscape);
      document.body.style.overflow = 'hidden';
    }
    return () => { document.removeEventListener('keydown', handleEscape); document.body.style.overflow = ''; };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCreate = async () => {
    if (!name.trim()) return;
    await createProjectItem({
      rootProjectId, parentItemId, itemType: 'subproject',
      name: name.trim(),
      owners: subprojectOwners.map(o => o.name),
      ownerIds: subprojectOwners.map(o => o.id),
      ownerGroupIds,
      collaborators: subprojectCollaborators.map(c => ({ id: c.id, name: c.name })),
      collaboratorGroupIds,
      dueDate: null, status, description: '', currentMilestone: milestone.trim(),
      priority: 'Medium',
    });
    onCreated();
    onClose();
  };

  // One picker, rendered twice. The two lists are mutually exclusive, so
  // whichever role you are editing hides anyone already holding the other --
  // the same rule AccessSection enforces on the detail page.
  const otherRole = (role: 'owner' | 'collaborator') =>
    role === 'owner' ? subprojectCollaborators : subprojectOwners;
  const otherRoleGroups = (role: 'owner' | 'collaborator') =>
    role === 'owner' ? collaboratorGroupIds : ownerGroupIds;

  const accessPicker = (role: 'owner' | 'collaborator') => {
    const selected = role === 'owner' ? subprojectOwners : subprojectCollaborators;
    const setSelected = role === 'owner' ? setSubprojectOwners : setSubprojectCollaborators;
    const selectedGroups = role === 'owner' ? ownerGroupIds : collaboratorGroupIds;
    const setSelectedGroups = role === 'owner' ? setOwnerGroupIds : setCollaboratorGroupIds;
    const search = role === 'owner' ? ownerSearch : collaboratorSearch;
    const setSearch = role === 'owner' ? setOwnerSearch : setCollaboratorSearch;
    const query = search.trim().toLowerCase();
    const takenIds = new Set(otherRole(role).map(p => p.id));
    const takenGroups = new Set(otherRoleGroups(role));

    return (
      <div style={{ border: '1px solid #d1d5db', borderRadius: 6, overflow: 'hidden' }}>
        <div style={{ padding: '6px 6px 4px', borderBottom: '1px solid #f3f4f6' }}>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5" style={{ color: '#9ca3af' }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search people or groups…"
              style={{ ...inputStyle, paddingLeft: 30 }}
            />
          </div>
        </div>
        <div style={{ padding: '4px', maxHeight: 160, overflowY: 'auto' }}>
          {people
            .filter(p => !takenIds.has(p.id) && p.name.toLowerCase().includes(query))
            .map((person) => {
              const isSelected = selected.some(o => o.id === person.id);
              return (
                <button
                  key={person.id}
                  type="button"
                  onClick={() => setSelected(prev =>
                    isSelected ? prev.filter(o => o.id !== person.id) : [...prev, { id: person.id, name: person.name }]
                  )}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
                  style={{ fontSize: 13, color: '#111827', backgroundColor: isSelected ? '#f3f4f6' : 'transparent' }}
                >
                  <Checkbox checked={isSelected} />
                  {person.name}
                </button>
              );
            })}

          {groups.filter(g => !takenGroups.has(g.id) && g.name.toLowerCase().includes(query)).length > 0 && (
            <div style={{ borderTop: '1px solid #f3f4f6', margin: '4px 0', paddingTop: 4 }}>
              <div style={{ fontSize: 10, color: '#9ca3af', padding: '2px 8px 4px', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                Groups
              </div>
            </div>
          )}
          {groups
            .filter(g => !takenGroups.has(g.id) && g.name.toLowerCase().includes(query))
            .map((g) => {
              const isSelected = selectedGroups.includes(g.id);
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setSelectedGroups(prev =>
                    isSelected ? prev.filter(id => id !== g.id) : [...prev, g.id]
                  )}
                  className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded transition-colors"
                  style={{ fontSize: 13, color: '#374151', backgroundColor: isSelected ? '#f3f4f6' : 'transparent' }}
                >
                  <Checkbox checked={isSelected} />
                  <GroupAvatarInitials name={g.name} size="xs" />
                  {g.name}
                  <span style={{ fontSize: 11, color: '#9ca3af' }}>
                    {g.members.length} member{g.members.length !== 1 ? 's' : ''}
                  </span>
                </button>
              );
            })}
        </div>
      </div>
    );
  };

  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <div className="drawer-content flex flex-col">
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <span style={{ fontSize: 13, fontWeight: 600, color: '#111827' }}>New Subproject</span>
          <button onClick={onClose} className="btn-icon"><X className="w-4 h-4" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          <div>
            <label style={labelStyle}>Name</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)}
              placeholder="Subproject name"
              style={inputStyle} autoFocus onKeyDown={(e) => e.key === 'Enter' && handleCreate()} />
          </div>
          <div>
            <label style={labelStyle}>Owners</label>
            {accessPicker('owner')}
            <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
              Can edit this subproject, everything nested under it, and its tasks.
            </p>
          </div>
          <div>
            <label style={labelStyle}>Collaborators</label>
            {accessPicker('collaborator')}
            <p style={{ fontSize: 11, color: '#9ca3af', marginTop: 4 }}>
              See it; edit only what they&apos;re assigned to. Everyone who can see the
              parent project already sees this.
            </p>
          </div>
          <div>
            <label style={labelStyle}>Current Milestone</label>
            <input type="text" value={milestone} onChange={(e) => setMilestone(e.target.value)}
              placeholder="Where is this up to?" style={inputStyle} />
          </div>
          <div>
            <label style={labelStyle}>Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)} style={inputStyle}>
              <option value="Not started">Not started</option>
              <option value="In progress">In progress</option>
              <option value="Done">Done</option>
              <option value="Blocked">Blocked</option>
            </select>
          </div>
        </div>
        <div className="px-5 py-4" style={{ borderTop: '1px solid #f3f4f6' }}>
          <button onClick={handleCreate} disabled={!name.trim()}
            className="btn-primary w-full disabled:opacity-40 disabled:cursor-not-allowed">
            Add Subproject
          </button>
        </div>
      </div>
    </>
  );
}

const fieldStyle = {
  fontSize: 13, padding: '2px 6px', borderRadius: 4,
  border: '1px solid #e5e7eb', outline: 'none', backgroundColor: '#fff', color: '#374151',
} as const;

// MultiOwnerSelector used to live here: a bare Owners dropdown, subproject-only,
// with no collaborator concept and no permission gate. It is gone. Subprojects
// now render the same AccessSection as projects and events, because
// 20260805000001 gave project_item_owners a `relationship` column and the two
// roles finally mean the same thing everywhere.
//
// It also resolved owner ids with `people.find(p => p.name === name)`, which is
// BUG-004 verbatim -- production has two people sharing a display name, and that
// lookup silently returned the first. AccessSection carries { id, name } pairs
// end to end, so that class of bug cannot recur here.

interface ProjectDetailViewProps {
  projectId: string;
  isSubproject?: boolean;
  onBack?: () => void;
  backLabel?: string;
}

function ProjectDetailView({ projectId, isSubproject = false, onBack, backLabel }: ProjectDetailViewProps) {
  const router = useRouter();
  const {
    projects, projectItems, projectResources, tasks, people, groups,
    updateProject, updateProjectItem, deleteProjectItem, deleteProject,
    updateTaskName, updateTaskOwner, updateTaskOwnerGroup, updateTaskDueDate, updateTaskStatus, deleteTask,
    addProjectResource, deleteProjectResource, refreshResources,
    currentUserRole, currentUserName, canEditEntity, canDeleteProjectItem, canDeleteEntity,
  } = useApp();

  const project = projects.find(p => p.id === projectId);
  const subprojectItem = isSubproject ? projectItems.find(i => i.id === projectId) : null;

  const name = isSubproject ? (subprojectItem?.name ?? 'Untitled') : (project?.name ?? 'Untitled');
  const description = isSubproject ? (subprojectItem?.description ?? '') : (project?.description ?? '');
  const status = isSubproject ? (subprojectItem?.status ?? 'Not started') : (project?.status ?? 'Not started');
  const owners = isSubproject ? (subprojectItem?.owners ?? []) : (project?.owners ?? []);
  // Index-aligned with `owners`; lets AccessSection identify an owner by id
  // rather than by display name (BUG-004).
  const ownerIds = isSubproject ? (subprojectItem?.ownerIds ?? []) : (project?.ownerIds ?? []);
  const milestone = isSubproject
    ? (subprojectItem?.currentMilestone ?? '')
    : (project?.currentMilestone ?? '');

  // Matches the RLS write policy, including ownership held through a group and
  // through any subproject above this one.
  //
  // This used to be canEditEntity('project', projectId) in BOTH modes -- so on a
  // subproject it looked the id up in state.projects, missed every time, and
  // returned false for everyone but a lead. A subproject's own owner never saw
  // their own delete button. The 'subproject' kind exists precisely for this.
  const canEdit = canEditEntity(isSubproject ? 'subproject' : 'project', projectId);
  const rootProjectId = isSubproject
    ? (subprojectItem?.rootProjectId ?? projectId)
    : projectId;
  const actualParentItemId = isSubproject ? projectId : null;

  const directItems = projectItems.filter(item =>
    item.rootProjectId === rootProjectId &&
    item.parentItemId === actualParentItemId
  );

  const directSubprojects = directItems.filter(item => item.itemType === 'subproject');
  const directTasks = tasks.filter(t =>
    t.projectId === rootProjectId &&
    t.parentProjectItemId === actualParentItemId
  );

  const [isAddSubprojectOpen, setIsAddSubprojectOpen] = useState(false);
  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [editingDesc, setEditingDesc] = useState(false);
  const [descValue, setDescValue] = useState(description);
  const [refreshKey, setRefreshKey] = useState(0);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState('');
  const [editingMilestone, setEditingMilestone] = useState(false);
  const [milestoneValue, setMilestoneValue] = useState('');
  const [addingResource, setAddingResource] = useState(false);
  const [newResourceLabel, setNewResourceLabel] = useState('');
  const [newResourceUrl, setNewResourceUrl] = useState('');

  useEffect(() => {
    setDescValue(description);
  }, [description]);

  const normalizedTasks = useMemo<NormalizedTask[]>(() =>
    directTasks.map(t => ({
      id: t.id,
      name: t.task,
      owners: t.owner ? [t.owner] : [],
      ownerGroup: t.ownerGroup ?? null,
      dueDate: t.dueDate,
      status: t.status,
    })),
    [directTasks]
  );

  const handleDescBlur = () => {
    setEditingDesc(false);
    if (isSubproject && subprojectItem) {
      updateProjectItem(subprojectItem.id, { description: descValue });
    } else if (project) {
      updateProject(project.id, { description: descValue });
    }
  };

  const saveName = () => {
    if (nameValue.trim()) {
      if (isSubproject && subprojectItem) updateProjectItem(subprojectItem.id, { name: nameValue.trim() });
      else if (project) updateProject(project.id, { name: nameValue.trim() });
    }
    setEditingName(false);
  };

  const saveStatus = (s: Status) => {
    if (isSubproject && subprojectItem) updateProjectItem(subprojectItem.id, { status: s });
    else if (project) updateProject(project.id, { status: s });
  };

  const saveOwners = (o: { id: string; name: string }[]) => {
    const names = o.map(x => x.name);
    const ids = o.map(x => x.id);
    if (isSubproject && subprojectItem) updateProjectItem(subprojectItem.id, { owners: names, ownerIds: ids });
    else if (project) updateProject(project.id, { owners: names, ownerIds: ids });
  };

  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [movingItem, setMovingItem] = useState<ProjectItem | null>(null);

  // A project takes its subprojects and tasks with it; a subproject takes its
  // nested tasks. The count is shown before confirming, not discovered after.
  const deletableChildCount = isSubproject
    ? tasks.filter(t => t.parentProjectItemId === projectId).length
    : projectItems.filter(i => i.rootProjectId === projectId).length
      + tasks.filter(t => t.projectId === projectId).length;

  const handleConfirmDelete = async () => {
    const result = isSubproject
      ? await deleteProjectItem(projectId)
      : await deleteProject(projectId);
    if (result && 'error' in result && result.error) return result;
    router.push(isSubproject ? `/projects/${rootProjectId}` : '/projects');
    return {};
  };

  const saveMilestone = () => {
    if (isSubproject && subprojectItem) updateProjectItem(subprojectItem.id, { currentMilestone: milestoneValue.trim() });
    else if (project) updateProject(project.id, { currentMilestone: milestoneValue.trim() });
    setEditingMilestone(false);
  };

  const handleAddResource = async () => {
    if (!newResourceLabel.trim() || !newResourceUrl.trim()) return;
    const ok = await addProjectResource(
      projectId, newResourceLabel.trim(), newResourceUrl.trim(),
      isSubproject ? 'subproject' : 'project',
    );
    if (!ok) return;
    setNewResourceLabel('');
    setNewResourceUrl('');
    setAddingResource(false);
  };

  const handleToggleDone = (item: ProjectItem) => {
    updateProjectItem(item.id, { status: item.status === 'Done' ? 'Not started' : 'Done' });
  };

  // entityType is checked as well as the id: a subproject's id is a uuid and a
  // project's is P-NNN, so a collision is unlikely rather than impossible, and
  // being explicit costs nothing.
  const resourceEntityType = isSubproject ? 'subproject' : 'project';
  const res = projectResources.filter(r =>
    r.projectId === projectId && r.entityType === resourceEntityType);

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <button
          onClick={onBack ?? (() => router.push('/projects'))}
          className="flex items-center gap-1.5 mb-5 hover:opacity-70 transition-opacity"
          style={{ fontSize: 12, color: '#9ca3af' }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {backLabel ?? 'Projects'}
        </button>

        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0 mr-4">
            <div className="flex items-center gap-2">
              {isSubproject && <FolderOpen className="w-5 h-5 flex-shrink-0" style={{ color: '#6b7280' }} />}
              {editingName ? (
                <input
                  type="text"
                  value={nameValue}
                  onChange={e => setNameValue(e.target.value)}
                  onBlur={saveName}
                  onKeyDown={e => e.key === 'Enter' && saveName()}
                  autoFocus
                  className="detail-title mb-0.5 w-full focus:outline-none"
                  style={{ border: 'none', borderBottom: '2px solid #e5e7eb', borderRadius: 0, padding: 0, background: 'transparent' }}
                />
              ) : (
                // Only clickable if the write would be allowed. It used to open
                // for anyone who could open the page, so a collaborator could
                // rename it, watch the change appear, and watch it roll back.
                <h1
                  className={`detail-title mb-0.5 ${canEdit ? 'cursor-pointer hover:opacity-70 transition-opacity' : ''}`}
                  onClick={canEdit ? () => { setNameValue(name); setEditingName(true); } : undefined}
                >
                  {name}
                </h1>
              )}
              <p className="detail-kicker mb-7">{isSubproject ? 'Subproject' : 'Project'}</p>
            </div>
          </div>
          {canDeleteEntity() && (
            <button
              onClick={() => setConfirmingDelete(true)}
              title={isSubproject ? 'Delete subproject' : 'Delete project'}
              className="btn-icon mt-1"
            >
              <Trash2 className="w-4 h-4" style={{ color: '#ef4444' }} />
            </button>
          )}
        </div>

        {confirmingDelete && (
          <DeleteEntityDialog
            entityLabel={isSubproject ? 'subproject' : 'project'}
            entityName={name}
            childCount={deletableChildCount}
            childLabel="item"
            onCancel={() => setConfirmingDelete(false)}
            onConfirm={handleConfirmDelete}
          />
        )}

        <div className="flex flex-wrap items-start gap-8 mb-8 pb-6" style={{ borderBottom: '1px solid #f3f4f6' }}>
          {/* One control for both. A subproject's access rows live in
              project_item_owners rather than the project_individual_access /
              project_visibility pair, but since 20260805000001 they carry the
              same two roles, so AccessSection routes by entityKind and the two
              cases are otherwise identical. */}
          <div>
            <AccessSection
              entityId={projectId}
              entityKind={isSubproject ? 'subproject' : 'project'}
              owners={owners}
              ownerIds={ownerIds}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">Status</div>
            {canEdit
              ? <StatusSelector status={status} onChange={saveStatus} />
              : <StatusPill status={status} />}
          </div>
          {/* Milestone and Resources are no longer project-only: project_items
              gained current_milestone, and unified_resources gained a
              'subproject' entity type (20260805000001). The subprojects table
              below used to render an em-dash in both columns forever. */}
          <div>
            <div className="field-label mb-1.5">Milestone</div>
            {editingMilestone ? (
              <input
                type="text"
                value={milestoneValue}
                onChange={e => setMilestoneValue(e.target.value)}
                onBlur={saveMilestone}
                onKeyDown={e => e.key === 'Enter' && saveMilestone()}
                autoFocus
                placeholder="Current milestone…"
                style={{ ...fieldStyle, width: 220 }}
              />
            ) : (
              <span
                onClick={canEdit ? () => { setMilestoneValue(milestone); setEditingMilestone(true); } : undefined}
                className={canEdit ? 'cursor-pointer hover:opacity-70 transition-opacity' : ''}
                style={{ fontSize: 13, color: milestone ? '#374151' : '#9ca3af' }}
              >
                {milestone || (canEdit ? 'Add milestone' : '—')}
              </span>
            )}
          </div>
          {(res.length > 0 || canEdit) && (
            <div>
              <div className="field-label mb-1.5">Resources</div>
              <div className="flex flex-wrap items-center gap-2">
                {res.map(r => (
                  <div key={r.id} className="flex items-center gap-1 group">
                    {r.resourceType === 'drive_file' ? (
                      <a href={r.driveWebViewLink ?? r.url} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1 hover:underline" style={{ fontSize: 12, color: '#3b82f6' }}>
                        {r.driveIconUrl ? <img src={r.driveIconUrl} alt="" className="w-3 h-3" /> : <ExternalLink className="w-3 h-3" />}
                        {r.driveFileName ?? r.label}
                      </a>
                    ) : (
                      <a href={r.url} target="_blank" rel="noreferrer"
                        className="flex items-center gap-1 hover:underline" style={{ fontSize: 12, color: '#3b82f6' }}>
                        <ExternalLink className="w-3 h-3" />
                        {r.label}
                      </a>
                    )}
                    {/* Attaching a resource is an edit; removing one destroys a
                        row with no undo behind it, so it follows the same
                        editors-only rule as deleting the project. */}
                    {canEdit && canDeleteEntity() && (
                      <button onClick={() => deleteProjectResource(r.id)}
                        className="opacity-0 group-hover:opacity-100 transition-opacity" title="Remove">
                        <X className="w-3 h-3" style={{ color: '#9ca3af' }} />
                      </button>
                    )}
                  </div>
                ))}
                {!canEdit ? null : addingResource ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={newResourceLabel}
                      onChange={e => setNewResourceLabel(e.target.value)}
                      placeholder="Label"
                      style={{ ...fieldStyle, width: 80 }}
                    />
                    <input
                      type="url"
                      value={newResourceUrl}
                      onChange={e => setNewResourceUrl(e.target.value)}
                      placeholder="https://..."
                      style={{ ...fieldStyle, width: 160 }}
                      autoFocus
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleAddResource();
                        if (e.key === 'Escape') { setAddingResource(false); setNewResourceLabel(''); setNewResourceUrl(''); }
                      }}
                    />
                    <button onClick={handleAddResource} style={{ fontSize: 12, color: '#3b82f6' }} className="hover:underline">Add</button>
                    <button onClick={() => { setAddingResource(false); setNewResourceLabel(''); setNewResourceUrl(''); }}
                      className="btn-icon"><X className="w-3 h-3" style={{ color: '#9ca3af' }} /></button>
                  </div>
                ) : (
                  <button
                    onClick={() => setAddingResource(true)}
                    style={{ fontSize: 12, color: '#3b82f6' }}
                    className="hover:underline"
                  >
                    Add link
                  </button>
                )}
                {canEdit && (
                  <DrivePickerButton entityType={resourceEntityType} entityId={projectId} onSuccess={refreshResources} />
                )}
              </div>
            </div>
          )}
          <div style={{ flexBasis: '100%' }}>
            <div className="field-label mb-2">Description</div>
            {editingDesc ? (
              <textarea
                value={descValue}
                onChange={(e) => setDescValue(e.target.value)}
                onBlur={handleDescBlur}
                autoFocus
                rows={3}
                className="w-full px-3 py-2 rounded-md focus:outline-none focus:ring-1 focus:ring-gray-300"
                style={{ fontSize: 13, color: '#374151', border: '1px solid #d1d5db', resize: 'vertical' }}
              />
            ) : (
              <p
                onClick={canEdit ? () => setEditingDesc(true) : undefined}
                className={`rounded px-1 ${canEdit ? 'cursor-pointer hover:bg-gray-50 transition-colors' : ''}`}
                style={{ fontSize: 13, color: descValue ? '#374151' : '#9ca3af', minHeight: 24, lineHeight: '1.6' }}
              >
                {descValue || (canEdit ? 'Click to add a description…' : 'No description')}
              </p>
            )}
          </div>
        </div>

        {/* Subprojects table */}
        <div className="mb-8">
          <div className="flex items-center justify-between mb-3">
            <h2 className="section-heading">{name} Subprojects</h2>
            {/* project_items_insert allows a lead, an owner of the root project,
                or -- since 20260805000001 -- an owner of the subproject this one
                would sit inside. canEdit resolves all three. The button was
                previously shown to everybody who could open the page. */}
            {canEdit && (
              <button
                onClick={() => setIsAddSubprojectOpen(true)}
                className="btn-secondary flex items-center gap-1.5"
                style={{ fontSize: 12, padding: '5px 10px' }}
              >
                <Plus className="w-3.5 h-3.5" />
                New Subproject
              </button>
            )}
          </div>
          <div style={{ borderTop: '1px solid #f3f4f6' }}>
            <table className="w-full">
              <thead>
                <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                  <th className="table-header px-3 py-2 w-8"></th>
                  <th className="table-header text-left px-4 py-2">Name</th>
                  <th className="table-header text-left px-4 py-2">Owners</th>
                  <th className="table-header text-left px-4 py-2">Current Milestone</th>
                  <th className="table-header text-left px-4 py-2">Status</th>
                  <th className="table-header text-left px-4 py-2">Resources</th>
                  <th className="table-header px-3 py-2 w-10"></th>
                </tr>
              </thead>
              <tbody>
                {directSubprojects.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="text-center py-8" style={{ fontSize: 13, color: '#9ca3af' }}>
                      No subprojects yet
                    </td>
                  </tr>
                ) : (
                  directSubprojects.map((item) => (
                    <tr key={item.id} className="table-row group">
                      <td className="px-3 py-2">
                        {/* Toggling status is an update, so it asks the update
                            question -- gated per row, because owning THIS
                            subproject is not the same as owning the one next to
                            it. It used to ask canDeleteProjectItem, which was
                            the same predicate until 20260811000001 split them:
                            an associate may now tick a subproject done while
                            being barred from the bin beside it. */}
                        <button
                          onClick={canEditEntity('subproject', item.id) ? () => handleToggleDone(item) : undefined}
                          disabled={!canEditEntity('subproject', item.id)}
                          title={canEditEntity('subproject', item.id)
                            ? (item.status === 'Done' ? 'Mark incomplete' : 'Mark complete')
                            : item.status}
                          className="flex items-center justify-center enabled:hover:opacity-70 transition-opacity disabled:cursor-default"
                        >
                          {item.status === 'Done'
                            ? <CheckCircle2 className="w-4 h-4" style={{ color: '#22c55e' }} />
                            : <Circle className="w-4 h-4" style={{ color: '#d1d5db' }} />
                          }
                        </button>
                      </td>
                      <td className="px-4 py-2">
                        <button
                          onClick={() => router.push(`/projects/${item.id}`)}
                          className="flex items-center gap-1.5 hover:underline text-left"
                          style={{ fontSize: 13, color: '#3b82f6', fontWeight: 500 }}
                        >
                          <FolderOpen className="w-3.5 h-3.5 flex-shrink-0" />
                          {item.name || 'Untitled'}
                        </button>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          {item.owners.length > 0
                            ? item.owners.map((o, i) => <Avatar key={i} name={o} size="sm" />)
                            : <span style={{ fontSize: 13, color: '#9ca3af' }}>—</span>
                          }
                        </div>
                      </td>
                      {/* Both of these were a hard-coded em-dash: a subproject
                          had no milestone field and could hold no resources.
                          20260805000001 gave it both. */}
                      <td className="table-cell px-4 py-2" style={{ fontSize: 13, color: item.currentMilestone ? '#374151' : '#9ca3af' }}>
                        {item.currentMilestone || '—'}
                      </td>
                      <td className="px-4 py-2">
                        <StatusPill status={item.status} />
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {projectResources.filter(r => r.entityType === 'subproject' && r.projectId === item.id).map(r => (
                            <a
                              key={r.id}
                              href={r.driveWebViewLink ?? r.url}
                              target="_blank"
                              rel="noreferrer"
                              onClick={e => e.stopPropagation()}
                              className="flex items-center gap-1 hover:underline"
                              style={{ fontSize: 12, color: '#3b82f6' }}
                            >
                              {r.resourceType === 'drive_file' && r.driveIconUrl
                                ? <img src={r.driveIconUrl} alt="" className="w-3 h-3" />
                                : <ExternalLink className="w-3 h-3" />}
                              {r.driveFileName ?? r.label}
                            </a>
                          ))}
                          {projectResources.filter(r => r.entityType === 'subproject' && r.projectId === item.id).length === 0 && (
                            <span style={{ fontSize: 13, color: '#9ca3af' }}>—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center justify-end gap-0.5">
                          {/* Moving is an edit, so it follows canEditEntity —
                              an associate may reorganise the tree even though
                              the bin beside it is editors-only. */}
                          {canEditEntity('subproject', item.id) && (
                            <button
                              onClick={() => setMovingItem(item)}
                              title="Move to another project or subproject"
                              className="btn-icon opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <FolderInput className="w-3.5 h-3.5" style={{ color: '#6b7280' }} />
                            </button>
                          )}
                          {canDeleteProjectItem(item.id) && (
                            <button
                              onClick={() => deleteProjectItem(item.id)}
                              title="Delete"
                              className="btn-icon opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              <Trash2 className="w-3.5 h-3.5" style={{ color: '#ef4444' }} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Tasks table */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="section-heading">{name} Tasks</h2>
            {/* tasks_insert: a lead, an owner of the parent project, or -- via
                can_write_task_parent_item (20260805000001) -- an owner of the
                subproject the task would sit in. Before that, a subproject
                owner could not add a task to their own subproject at all. */}
            {canEdit && (
              <button
                onClick={() => setIsAddTaskOpen(true)}
                className="btn-secondary flex items-center gap-1.5"
                style={{ fontSize: 12, padding: '5px 10px' }}
              >
                <Plus className="w-3.5 h-3.5" />
                New Task
              </button>
            )}
          </div>

          {/* Groups, not an empty array. Everything downstream -- RLS,
              get_creation_recipients, calendar_feed, the reminder resolvers --
              has always supported group-assigned project tasks; only this
              call site withheld them (CLOSEOUT §7c). */}
          <TasksTable
            tasks={normalizedTasks}
            people={people}
            groups={groups}
            ownerMode="single-or-group"
            defaultShowCompleted={true}
            onToggleComplete={(task) => updateTaskStatus(task.id, task.status === 'Done' ? 'Not started' : 'Done')}
            onStatusChange={(task, s) => updateTaskStatus(task.id, s)}
            onDelete={(task) => deleteTask(task.id)}
            onNameChange={(task, name) => updateTaskName(task.id, name)}
            onOwnerChange={(task, owners, ownerGroup, ownerIds, ownerGroupId) => {
              if (ownerGroup !== null) updateTaskOwnerGroup(task.id, ownerGroup, ownerGroupId);
              else updateTaskOwner(task.id, owners[0] ?? null, ownerIds[0] ?? null);
            }}
            onDueDateChange={(task, dueDate) => updateTaskDueDate(task.id, dueDate)}
          />

          <MarketingRequests
            entityType={isSubproject ? 'subproject' : 'project'}
            entityId={projectId}
            canManage={canEdit}
          />
        </div>
      </div>

      {movingItem && (
        <MoveItemDialog item={movingItem} onClose={() => setMovingItem(null)} />
      )}

      <NewItemDrawer
        isOpen={isAddSubprojectOpen}
        onClose={() => setIsAddSubprojectOpen(false)}
        rootProjectId={rootProjectId}
        parentItemId={actualParentItemId}
        onCreated={() => setRefreshKey(k => k + 1)}
      />
      {/* Project tasks now use the same drawer as event tasks (BUG-016) --
          projectContext swaps the event picker for this project/subproject. */}
      <NewTaskDrawer
        isOpen={isAddTaskOpen}
        onClose={() => setIsAddTaskOpen(false)}
        projectContext={{ rootProjectId, parentItemId: actualParentItemId }}
        onCreated={() => setRefreshKey(k => k + 1)}
      />
    </div>
  );
}

export default function ProjectDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const { projects, projectItems, getVisibleProjectIds } = useApp();

  const isTopLevelProject = projects.some(p => p.id === id);
  const subprojectItem = projectItems.find(i => i.id === id && i.itemType === 'subproject');
  const visibleIds = getVisibleProjectIds();

  if (isTopLevelProject) {
    if (!visibleIds.includes(id)) {
      return (
        <div className="p-8">
          <p style={{ fontSize: 13, color: '#9ca3af' }}>You don&apos;t have permission to view this project.</p>
          <button onClick={() => router.push('/projects')} className="btn-secondary mt-4">Back to Projects</button>
        </div>
      );
    }
    return <ProjectDetailView projectId={id} />;
  }

  if (subprojectItem) {
    const rootProject = projects.find(p => p.id === subprojectItem.rootProjectId);
    return (
      <ProjectDetailView
        projectId={id}
        isSubproject
        onBack={() => router.back()}
        backLabel={rootProject?.name ?? 'Project'}
      />
    );
  }

  return (
    <div className="p-8">
      <p style={{ fontSize: 13, color: '#9ca3af' }}>Project not found.</p>
      <button onClick={() => router.push('/projects')} className="btn-secondary mt-4">Back to Projects</button>
    </div>
  );
}
