'use client';

import React, { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, isOrgMemberRole, Project, ProjectItem, ProjectResource } from '@/lib/store';
import { StatusPill } from '@/components/shared/StatusPill';
import { AccessAvatars } from '@/components/shared/AccessAvatars';
import { NewProjectDrawer } from '@/components/shared/NewProjectDrawer';
import { MoveItemDialog } from '@/components/shared/MoveItemDialog';
import { Lock, Plus, Trash2, ChevronUp, ChevronDown, ChevronsUpDown, ChevronRight, FolderOpen, FolderInput } from 'lucide-react';

type SortKey = 'name' | 'status' | 'milestone';
type SortDir = 'asc' | 'desc';

/** Resource links, rendered inline. Projects and subprojects share this; events
 *  use ResourcesCell's "N files" dropdown instead, which is a deliberate
 *  difference rather than an oversight (docs/05 §5.2). */
function ProjectResourceLinks({ resources }: { resources: ProjectResource[] }) {
  if (resources.length === 0) return <span style={{ fontSize: 13, color: '#9ca3af' }}>—</span>;
  return (
    <div className="flex flex-wrap gap-2">
      {resources.map(r => (
        <a
          key={r.id}
          href={r.driveWebViewLink ?? r.url}
          target="_blank"
          rel="noreferrer"
          className="hover:underline flex items-center gap-1"
          style={{ fontSize: 12, color: '#3b82f6' }}
        >
          {r.resourceType === 'drive_file' && r.driveIconUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={r.driveIconUrl} alt="" className="w-3 h-3" />
          )}
          {r.driveFileName ?? r.label}
        </a>
      ))}
    </div>
  );
}

function SortIcon({ col, sortKey, sortDir }: { col: SortKey; sortKey: SortKey | null; sortDir: SortDir }) {
  if (sortKey !== col) return <ChevronsUpDown className="w-3 h-3 ml-1 opacity-20" />;
  return sortDir === 'asc'
    ? <ChevronUp className="w-3 h-3 ml-1 opacity-70" />
    : <ChevronDown className="w-3 h-3 ml-1 opacity-70" />;
}

const thBtnStyle = {
  background: 'none', border: 'none', padding: 0, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', fontSize: 11,
  fontWeight: 500, textTransform: 'uppercase' as const, letterSpacing: '0.05em', color: '#9ca3af',
} as const;

export default function ProjectsPage() {
  const router = useRouter();
  const { projects, projectItems, projectResources, projectVisibility, getVisibleProjectIds, currentUserRole, canEditEntity, canDeleteProjectItem, deleteProject, deleteProjectItem, groups } = useApp();

  const visibleIds = getVisibleProjectIds();
  const visibleProjects = projects.filter(p => visibleIds.includes(p.id));

  const [isNewOpen, setIsNewOpen] = useState(false);
  const [movingItem, setMovingItem] = useState<ProjectItem | null>(null);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());

  const handleSort = (key: SortKey) => {
    if (sortKey === null || sortKey !== key) { setSortKey(key); setSortDir('asc'); }
    else if (sortDir === 'asc') setSortDir('desc');
    else setSortKey(null);
  };

  const sortedProjects = useMemo(() => {
    if (!sortKey) return visibleProjects;
    return [...visibleProjects].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'name') cmp = (a.name || '').localeCompare(b.name || '');
      else if (sortKey === 'status') cmp = a.status.localeCompare(b.status);
      else if (sortKey === 'milestone') cmp = (a.currentMilestone || '').localeCompare(b.currentMilestone || '');
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [visibleProjects, sortKey, sortDir]);

  const getDirectSubprojects = (projectId: string): ProjectItem[] =>
    projectItems.filter(item =>
      item.rootProjectId === projectId &&
      item.parentItemId === null &&
      item.itemType === 'subproject'
    );

  const hasNestedSubprojects = (subprojectId: string, rootProjectId: string): boolean =>
    projectItems.some(item =>
      item.rootProjectId === rootProjectId &&
      item.parentItemId === subprojectId &&
      item.itemType === 'subproject'
    );

  const toggleExpand = (projectId: string) => {
    setExpandedProjects(prev => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const handleRowClick = (project: Project) => {
    router.push(`/projects/${project.id}`);
  };

  const handleNewCreated = (id: string) => {
    router.push(`/projects/${id}`);
  };

  const rows: React.ReactNode[] = [];

  for (const project of sortedProjects) {
    const res = projectResources.filter(r => r.projectId === project.id && r.entityType === 'project');
    const directSubprojects = getDirectSubprojects(project.id);
    const hasSubprojects = directSubprojects.length > 0;
    const isExpanded = expandedProjects.has(project.id);

    const pvis = projectVisibility.find(pv => pv.projectId === project.id);
    // Owners excluded by id where available (BUG-004): with two people sharing
    // a display name, a name-based exclusion dropped the wrong one.
    const collabPeople = (pvis?.individuals ?? [])
      .filter(p => !(p.id ? (project.ownerIds ?? []).includes(p.id) : project.owners.includes(p.name)));
    // Split group access by role: owner groups go in the Owners column,
    // collaborator groups in the Collaborators column — each as an avatar, not
    // a "2g" count. Names resolved from the store so hover identifies them.
    const ownerGroups = Object.entries(pvis?.groups ?? {})
      .filter(([, a]) => a === 'owner')
      .map(([id]) => ({ id, name: groups.find(g => g.id === id)?.name ?? id }));
    const collabGroups = Object.entries(pvis?.groups ?? {})
      .filter(([, a]) => a === 'collaborator')
      .map(([id]) => ({ id, name: groups.find(g => g.id === id)?.name ?? id }));

    rows.push(
      <tr key={project.id} onClick={() => handleRowClick(project)} className="table-row cursor-pointer group">
        <td className="table-cell px-4 py-2 font-medium">
          <div className="flex items-center">
            <span
              className="flex-shrink-0 mr-1.5"
              style={{ width: 20 }}
              onClick={(e) => { if (hasSubprojects) { e.stopPropagation(); toggleExpand(project.id); } }}
            >
              {hasSubprojects ? (
                <ChevronRight
                  className="w-3.5 h-3.5 transition-transform cursor-pointer hover:opacity-70"
                  style={{
                    color: '#9ca3af',
                    transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                  }}
                />
              ) : null}
            </span>
            {project.name || 'Untitled Project'}
          </div>
        </td>
        <td className="px-4 py-2">
          <AccessAvatars people={project.owners} groups={ownerGroups} max={5} />
        </td>
        <td className="table-cell px-4 py-2">{project.currentMilestone || '—'}</td>
        <td className="px-4 py-2"><StatusPill status={project.status} /></td>
        <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
          {res.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {res.map(r => (
                r.resourceType === 'drive_file' ? (
                  <a key={r.id} href={r.driveWebViewLink ?? r.url} target="_blank" rel="noreferrer"
                    className="hover:underline flex items-center gap-1" style={{ fontSize: 12, color: '#3b82f6' }}>
                    {r.driveIconUrl && <img src={r.driveIconUrl} alt="" className="w-3 h-3" />}
                    {r.driveFileName ?? r.label}
                  </a>
                ) : (
                  <a key={r.id} href={r.url} target="_blank" rel="noreferrer"
                    className="hover:underline" style={{ fontSize: 12, color: '#3b82f6' }}>
                    {r.label}
                  </a>
                )
              ))}
            </div>
          ) : (
            <span style={{ fontSize: 13, color: '#9ca3af' }}>—</span>
          )}
        </td>
        <td className="px-4 py-2">
          <AccessAvatars people={collabPeople.map(p => p.name)} groups={collabGroups} />
        </td>
        <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-1">
          </div>
        </td>
      </tr>
    );

    if (isExpanded && hasSubprojects) {
      for (const sub of directSubprojects) {
        const subHasNested = hasNestedSubprojects(sub.id, project.id);
        rows.push(
          <tr
            key={`sub-${sub.id}`}
            onClick={() => router.push(`/projects/${sub.id}`)}
            className="table-row cursor-pointer group"
            style={{ backgroundColor: '#fafafa' }}
          >
            <td className="table-cell px-4 py-2 font-medium">
              {/* Mirrors parent row layout: [20px chevron area][6px gap][folder icon][6px gap][name]
                  Folder icon lands at exactly 26px — same x-position as parent project name */}
              <div className="flex items-center">
                <span className="flex-shrink-0 mr-1.5" style={{ width: 20 }}>
                  {subHasNested ? (
                    <ChevronRight
                      className="w-3.5 h-3.5 cursor-pointer hover:opacity-70"
                      style={{ color: '#9ca3af' }}
                      onClick={(e) => { e.stopPropagation(); router.push(`/projects/${sub.id}`); }}
                    />
                  ) : null}
                </span>
                <FolderOpen className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#9ca3af', marginRight: 6 }} />
                <span style={{ fontSize: 13, color: '#374151' }}>{sub.name || 'Untitled Subproject'}</span>
              </div>
            </td>
            <td className="px-4 py-2">
              <AccessAvatars
                people={sub.owners}
                groups={(sub.ownerGroupIds ?? []).map(id => ({ id, name: groups.find(g => g.id === id)?.name ?? id }))}
                max={5}
              />
            </td>
            {/* Milestone, Resources and Collaborators were all a hard-coded
                em-dash: a subproject had none of the three. 20260805000001
                gave it all three, so these columns now carry real values. */}
            <td className="table-cell px-4 py-2" style={{ color: sub.currentMilestone ? '#374151' : '#9ca3af' }}>
              {sub.currentMilestone || '—'}
            </td>
            <td className="px-4 py-2"><StatusPill status={sub.status} /></td>
            <td className="px-4 py-2" onClick={(e) => e.stopPropagation()}>
              <ProjectResourceLinks
                resources={projectResources.filter(r => r.entityType === 'subproject' && r.projectId === sub.id)}
              />
            </td>
            <td className="px-4 py-2">
              <AccessAvatars
                people={sub.collaborators}
                groups={(sub.collaboratorGroupIds ?? []).map(id => ({ id, name: groups.find(g => g.id === id)?.name ?? id }))}
                max={3}
              />
            </td>
            <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-end gap-0.5">
                {canEditEntity('subproject', sub.id) && (
                  <button
                    onClick={() => setMovingItem(sub)}
                    title="Move to another project or subproject"
                    className="btn-icon opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <FolderInput className="w-3.5 h-3.5" style={{ color: '#6b7280' }} />
                  </button>
                )}
                {canDeleteProjectItem(sub.id) && (
                  <button
                    onClick={() => deleteProjectItem(sub.id)}
                    title="Delete subproject"
                    className="btn-icon opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="w-3.5 h-3.5" style={{ color: '#ef4444' }} />
                  </button>
                )}
              </div>
            </td>
          </tr>
        );
      }
    }
  }

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="page-title">Projects</h1>
            <p className="page-subtitle">{visibleProjects.length} project{visibleProjects.length !== 1 ? 's' : ''}</p>
          </div>
          {isOrgMemberRole(currentUserRole) && (
            <button onClick={() => setIsNewOpen(true)} className="btn-primary flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              New Project
            </button>
          )}
        </div>

        <div style={{ borderTop: '1px solid #f3f4f6' }}>
          <table className="w-full">
            <thead>
              <tr style={{ borderBottom: '1px solid #f3f4f6' }}>
                <th className="table-header text-left px-4 py-2">
                  <button style={thBtnStyle} onClick={() => handleSort('name')}>
                    Name <SortIcon col="name" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header text-left px-4 py-2">Owners</th>
                <th className="table-header text-left px-4 py-2">
                  <button style={thBtnStyle} onClick={() => handleSort('milestone')}>
                    Current Milestone <SortIcon col="milestone" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header text-left px-4 py-2">
                  <button style={thBtnStyle} onClick={() => handleSort('status')}>
                    Status <SortIcon col="status" sortKey={sortKey} sortDir={sortDir} />
                  </button>
                </th>
                <th className="table-header text-left px-4 py-2">Resources</th>
                <th className="table-header text-left px-4 py-2" style={{ fontSize: 11, fontWeight: 500, textTransform: 'uppercase' as const, letterSpacing: '0.05em', color: '#9ca3af' }}>Collaborators</th>
                <th className="table-header px-3 py-2 w-16"></th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-16" style={{ fontSize: 13, color: '#9ca3af' }}>
                    No projects yet — create your first one
                  </td>
                </tr>
              ) : rows}
            </tbody>
          </table>
        </div>
      </div>

      {movingItem && (
        <MoveItemDialog item={movingItem} onClose={() => setMovingItem(null)} />
      )}

      <NewProjectDrawer isOpen={isNewOpen} onClose={() => setIsNewOpen(false)} onCreated={handleNewCreated} />

    </div>
  );
}
