'use client';

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useApp, Status, Priority, isPersonalTask } from '@/lib/store';
import { ChevronDown, List, Kanban, GanttChart, SlidersHorizontal } from 'lucide-react';
import { TaskListView, TaskSection } from '@/components/my-work/TaskListView';
import { TaskComposerHandle } from '@/components/my-work/TaskComposer';
import { TaskDetailDrawer, ParentOption } from '@/components/my-work/TaskDetailDrawer';
import { MyTask, parseDate, startOfToday } from '@/components/my-work/types';
import { KanbanView, TimelineView, WorkItem } from '@/components/my-work/BoardViews';

type ViewMode = 'list' | 'kanban' | 'timeline';
type DueFilter = 'all' | 'overdue' | 'this-week';
type PriorityFilter = Priority | 'all';

const PERSONAL_SECTION = 'personal';

export default function MyWorkPage() {
  const {
    tasks, smallEvents, bigEvents, projects, projectItems, groups,
    currentUserName, currentPersonId, myTaskOrder,
    updateTaskStatus, updateTaskName, updateTaskNotes, updateTaskDueDate,
    updateSmallEvent, updateBigEvent, updateProject,
    createPersonalTask, createTask, setTaskParent, reorderMyTasks, deleteTask,
    canEditEntity, canDeleteTask,
    getVisibleEventIds, getVisibleProjectIds,
  } = useApp();

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [viewDropdownOpen, setViewDropdownOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [dueFilter, setDueFilter] = useState<DueFilter>('all');
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>('all');
  const [typeFilter, setTypeFilter] = useState<string[]>(['tasks', 'events', 'projects']);
  const [showCompletedBoards, setShowCompletedBoards] = useState(false);

  const [openTaskId, setOpenTaskId] = useState<string | null>(null);
  const composerRef = useRef<TaskComposerHandle>(null);

  // localStorage is read in an effect rather than in useState's initialiser:
  // the initialiser runs during the server render too, where `window` is
  // undefined, and returning a different value there than on the client is a
  // hydration mismatch.
  useEffect(() => {
    const saved = localStorage.getItem('mywork-view') as ViewMode | null;
    if (saved === 'list' || saved === 'kanban' || saved === 'timeline') setViewMode(saved);
  }, []);
  useEffect(() => { localStorage.setItem('mywork-view', viewMode); }, [viewMode]);

  // "n" anywhere on the page puts the caret in the composer. Ignored while
  // typing, and while any dialog is open, so it can never eat a keystroke.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'n' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (openTaskId) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      e.preventDefault();
      composerRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [openTaskId]);

  const visibleEventIds = getVisibleEventIds();
  const visibleProjectIds = getVisibleProjectIds();

  // Matched on person id, not display name. A rename used to silently empty
  // this page of everything held via a group.
  const myGroupIds = useMemo(
    () => groups.filter(g => g.memberIds.includes(currentPersonId)).map(g => g.id),
    [groups, currentPersonId]
  );

  const ownsEntity = useCallback(
    (owners: string[], ownerIds?: (string | null)[]) => {
      if (ownerIds && ownerIds.length > 0) {
        if (ownerIds.some(id => id != null && id === currentPersonId)) return true;
        // Only fall back to the name for slots with no id recorded, so a legacy
        // row still works without re-opening the collision for resolved ones.
        return owners.some((name, i) => ownerIds[i] == null && name === currentUserName);
      }
      return owners.includes(currentUserName);
    },
    [currentPersonId, currentUserName]
  );

  const mine = useCallback(
    (t: { ownerId: string | null; owner: string | null; ownerGroupId: string | null; createdBy: string | null }) => {
      if (t.ownerId) return t.ownerId === currentPersonId;
      if (t.ownerGroupId && myGroupIds.includes(t.ownerGroupId)) return true;
      if (t.owner) return t.owner === currentUserName;
      return t.createdBy === currentPersonId;
    },
    [currentPersonId, currentUserName, myGroupIds]
  );

  // ---- The list ------------------------------------------------------------

  const parentNameOf = useCallback((t: { eventId: string | null; projectId: string | null; parentProjectItemId: string | null }) => {
    if (t.eventId) {
      const small = smallEvents.find(e => e.id === t.eventId);
      if (small) return { name: small.name || t.eventId, url: `/small-events/${t.eventId}`, kind: 'event' as const, id: t.eventId };
      const big = bigEvents.find(e => e.id === t.eventId);
      return { name: big?.name || t.eventId, url: `/big-events/${t.eventId}`, kind: 'event' as const, id: t.eventId };
    }
    // Checked before projectId: a task inside a subproject carries both, and
    // the subproject is the one it actually lives in.
    if (t.parentProjectItemId) {
      const item = projectItems.find(i => i.id === t.parentProjectItemId);
      return {
        name: item?.name || 'Subproject',
        url: `/projects/${t.parentProjectItemId}`,
        kind: 'subproject' as const,
        id: t.parentProjectItemId,
      };
    }
    if (t.projectId) {
      const project = projects.find(p => p.id === t.projectId);
      return {
        name: project?.name || t.projectId,
        url: `/projects/${t.projectId}`,
        kind: 'project' as const,
        id: t.projectId,
      };
    }
    return { name: '', url: null, kind: 'personal' as const, id: null };
  }, [smallEvents, bigEvents, projects, projectItems]);

  const myTasks = useMemo<MyTask[]>(() => {
    return tasks
      .filter(t => {
        if (isPersonalTask(t)) return t.ownerId === currentPersonId || t.createdBy === currentPersonId;
        const reachable =
          (t.eventId != null && visibleEventIds.includes(t.eventId)) ||
          (t.projectId != null && visibleProjectIds.includes(t.projectId));
        return reachable && mine(t);
      })
      .map(t => {
        const parent = parentNameOf(t);
        return {
          id: t.id,
          title: t.task,
          status: t.status,
          dueDate: t.dueDate,
          notes: t.notes ?? '',
          createdAt: t.createdAt,
          parentKind: parent.kind,
          parentId: parent.id,
          parentName: parent.name,
          parentUrl: parent.url,
          canDelete: canDeleteTask(t.id),
        };
      });
  }, [tasks, currentPersonId, visibleEventIds, visibleProjectIds, mine, parentNameOf, canDeleteTask]);

  const filteredTasks = useMemo(() => myTasks.filter(t => {
    if (!typeFilter.includes('tasks')) return false;
    if (dueFilter !== 'all') {
      const d = parseDate(t.dueDate);
      if (dueFilter === 'overdue') {
        if (!d || t.status === 'Done' || d >= startOfToday()) return false;
      }
      if (dueFilter === 'this-week') {
        if (!d) return false;
        const today = startOfToday();
        if (d < today || d.getTime() > today.getTime() + 7 * 86400000) return false;
      }
    }
    return true;
  }), [myTasks, typeFilter, dueFilter]);

  // Order within a section: whatever this person dragged it to, then due date,
  // then oldest first. Anything never dragged sorts after everything that was,
  // rather than jumping to the top of the list on first load.
  const sortTasks = useCallback((list: MyTask[]) => {
    return [...list].sort((a, b) => {
      const pa = myTaskOrder[a.id];
      const pb = myTaskOrder[b.id];
      if (pa !== undefined && pb !== undefined) return pa - pb;
      if (pa !== undefined) return -1;
      if (pb !== undefined) return 1;
      const da = parseDate(a.dueDate)?.getTime() ?? Infinity;
      const db = parseDate(b.dueDate)?.getTime() ?? Infinity;
      if (da !== db) return da - db;
      return (a.createdAt ?? '').localeCompare(b.createdAt ?? '');
    });
  }, [myTaskOrder]);

  const sectionKeyOf = (t: MyTask) =>
    t.parentKind === 'personal' ? PERSONAL_SECTION : `${t.parentKind}:${t.parentId}`;

  const sections = useMemo<TaskSection[]>(() => {
    const personal = filteredTasks.filter(t => t.parentKind === 'personal');

    const byParent = new Map<string, MyTask[]>();
    for (const t of filteredTasks) {
      if (t.parentKind === 'personal') continue;
      const key = sectionKeyOf(t);
      if (!byParent.has(key)) byParent.set(key, []);
      byParent.get(key)!.push(t);
    }

    const out: TaskSection[] = [{
      key: PERSONAL_SECTION,
      title: 'My tasks',
      href: null,
      tasks: sortTasks(personal),
      canAdd: true,   // available to every role: nobody else can see these
      addPlaceholder: 'Add a task',
    }];

    for (const [key, list] of byParent) {
      const first = list[0];
      const kind: 'big' | 'small' | 'project' | 'subproject' =
        first.parentKind === 'project' ? 'project'
        : first.parentKind === 'subproject' ? 'subproject'
        : (bigEvents.some(e => e.id === first.parentId) ? 'big' : 'small');
      out.push({
        key,
        title: first.parentName,
        href: first.parentUrl,
        tasks: sortTasks(list),
        canAdd: first.parentId ? canEditEntity(kind, first.parentId) : false,
        addPlaceholder: `Add a task to ${first.parentName}`,
      });
    }

    return out;
  }, [filteredTasks, sortTasks, bigEvents, canEditEntity]);

  // Every event and project this person may put a task into. Feeds the drawer's
  // "move to" control; the ones they cannot write to are simply not offered,
  // because the alternative is an option that always fails.
  const parentOptions = useMemo<ParentOption[]>(() => {
    const opts: ParentOption[] = [];
    for (const e of bigEvents) {
      if (visibleEventIds.includes(e.id) && canEditEntity('big', e.id)) {
        opts.push({ key: `event:${e.id}`, id: e.id, kind: 'event', eventType: 'big', label: e.name || e.id });
      }
    }
    for (const e of smallEvents) {
      if (visibleEventIds.includes(e.id) && canEditEntity('small', e.id)) {
        opts.push({ key: `event:${e.id}`, id: e.id, kind: 'event', eventType: 'small', label: e.name || e.id });
      }
    }
    for (const p of projects) {
      if (visibleProjectIds.includes(p.id) && canEditEntity('project', p.id)) {
        opts.push({ key: `project:${p.id}`, id: p.id, kind: 'project', label: p.name || p.id });
      }
    }
    return opts.sort((a, b) => a.label.localeCompare(b.label));
  }, [bigEvents, smallEvents, projects, visibleEventIds, visibleProjectIds, canEditEntity]);

  const openTask = useMemo(
    () => myTasks.find(t => t.id === openTaskId) ?? null,
    [myTasks, openTaskId]
  );

  // ---- Actions -------------------------------------------------------------

  /** A section key back into the three columns a task's parent is spread over.
   *  A subproject needs its root project id too, because tasks under an item
   *  carry both and the RLS policies read both. */
  const parentFromSectionKey = useCallback((sectionKey: string) => {
    const sep = sectionKey.indexOf(':');
    const kind = sectionKey.slice(0, sep);
    const id = sectionKey.slice(sep + 1);
    if (kind === 'event') return { eventId: id, projectId: null, parentProjectItemId: null };
    if (kind === 'project') return { eventId: null, projectId: id, parentProjectItemId: null };
    const root = projectItems.find(i => i.id === id)?.rootProjectId ?? null;
    return { eventId: null, projectId: root, parentProjectItemId: id };
  }, [projectItems]);

  const handleCreate = useCallback(async (sectionKey: string, title: string): Promise<boolean> => {
    if (sectionKey === PERSONAL_SECTION) {
      return (await createPersonalTask(title)) !== null;
    }
    await createTask({
      ...parentFromSectionKey(sectionKey),
      task: title,
      owner: currentUserName,
      ownerId: currentPersonId || null,
      ownerGroup: null,
      ownerGroupId: null,
      status: 'Not started',
      dueDate: null,
    });
    return true;
  }, [createPersonalTask, createTask, parentFromSectionKey, currentUserName, currentPersonId]);

  const handleToggle = useCallback((task: MyTask) => {
    updateTaskStatus(task.id, task.status === 'Done' ? 'Not started' : 'Done');
  }, [updateTaskStatus]);

  const handleReorder = useCallback((_sectionKey: string, orderedIds: string[]) => {
    void reorderMyTasks(orderedIds);
  }, [reorderMyTasks]);

  const handleMoveToSection = useCallback((task: MyTask, sectionKey: string) => {
    if (sectionKey === sectionKeyOf(task)) return;
    // Attaching is one-way on purpose. Dropping a shared task into "My tasks"
    // would detach it from its event -- removing it from everybody else's view
    // of that event, from a drag gesture, with no confirmation. Personal ->
    // real is the flow this page exists to support; the reverse is refused.
    if (sectionKey === PERSONAL_SECTION) return;
    void setTaskParent(task.id, parentFromSectionKey(sectionKey));
  }, [setTaskParent, parentFromSectionKey]);

  const handleMoveFromDrawer = useCallback((taskId: string, option: ParentOption | null) => {
    if (!option) { void setTaskParent(taskId, null); return; }
    void setTaskParent(taskId, option.kind === 'event' ? { eventId: option.id } : { projectId: option.id });
  }, [setTaskParent]);

  // ---- Board and timeline --------------------------------------------------
  // These two still show events and projects alongside tasks, which is what
  // they are for. The list deliberately does not.

  const workItems = useMemo<WorkItem[]>(() => {
    const items: WorkItem[] = [];

    bigEvents
      .filter(e => visibleEventIds.includes(e.id) && ownsEntity(e.owners, e.ownerIds))
      .forEach(e => items.push({
        id: e.id, name: e.name, kind: 'event', eventType: 'big',
        priority: e.priority, owners: e.owners, status: e.status,
        startDate: e.startDate, endDate: e.endDate, dueDate: null,
        createdAt: e.createdAt, parentName: '', parentUrl: null, groupId: e.id,
      }));

    smallEvents
      .filter(e => visibleEventIds.includes(e.id) && ownsEntity(e.owners, e.ownerIds))
      .forEach(e => items.push({
        id: e.id, name: e.name, kind: 'event', eventType: 'small',
        priority: e.priority, owners: e.owners, status: e.status,
        startDate: e.startDate, endDate: e.endDate, dueDate: null,
        createdAt: e.createdAt, parentName: '', parentUrl: null, groupId: e.id,
      }));

    projects
      .filter(p => visibleProjectIds.includes(p.id) && ownsEntity(p.owners, p.ownerIds))
      .forEach(p => items.push({
        id: p.id, name: p.name, kind: 'project',
        owners: p.owners, status: p.status,
        startDate: null, endDate: null, dueDate: null,
        createdAt: p.createdAt, parentName: '', parentUrl: null, groupId: p.id,
      }));

    for (const t of myTasks) {
      items.push({
        id: t.id, name: t.title, kind: 'task', owners: [],
        status: t.status, startDate: null, endDate: null, dueDate: t.dueDate,
        createdAt: t.createdAt,
        parentName: t.parentName, parentUrl: t.parentUrl,
        groupId: t.parentId ?? PERSONAL_SECTION,
      });
    }

    return items;
  }, [bigEvents, smallEvents, projects, myTasks, visibleEventIds, visibleProjectIds, ownsEntity]);

  const filteredWorkItems = useMemo(() => workItems.filter(item => {
    if (item.kind === 'task' && !typeFilter.includes('tasks')) return false;
    if (item.kind === 'project' && !typeFilter.includes('projects')) return false;
    if (item.kind === 'event' && !typeFilter.includes('events')) return false;
    if (!showCompletedBoards && item.status === 'Done') return false;
    if (priorityFilter !== 'all' && item.priority !== priorityFilter) return false;
    if (dueFilter !== 'all') {
      const d = parseDate(item.dueDate ?? item.endDate);
      if (dueFilter === 'overdue') {
        if (!d || item.status === 'Done' || d >= startOfToday()) return false;
      }
      if (dueFilter === 'this-week') {
        if (!d) return false;
        const today = startOfToday();
        if (d < today || d.getTime() > today.getTime() + 7 * 86400000) return false;
      }
    }
    return true;
  }), [workItems, typeFilter, showCompletedBoards, priorityFilter, dueFilter]);

  const handleBoardStatusChange = (item: WorkItem, s: Status) => {
    if (item.kind === 'task') updateTaskStatus(item.id, s);
    else if (item.kind === 'event') {
      if (item.eventType === 'big') updateBigEvent(item.id, { status: s });
      else updateSmallEvent(item.id, { status: s });
    } else if (item.kind === 'project') updateProject(item.id, { status: s });
  };

  // ---- Chrome --------------------------------------------------------------

  const VIEW_OPTIONS: { key: ViewMode; label: string; icon: React.ReactNode }[] = [
    { key: 'list', label: 'List', icon: <List className="w-3.5 h-3.5" /> },
    { key: 'kanban', label: 'Kanban', icon: <Kanban className="w-3.5 h-3.5" /> },
    { key: 'timeline', label: 'Timeline', icon: <GanttChart className="w-3.5 h-3.5" /> },
  ];
  const currentView = VIEW_OPTIONS.find(v => v.key === viewMode)!;

  const activeFilterCount =
    (dueFilter !== 'all' ? 1 : 0) +
    (priorityFilter !== 'all' ? 1 : 0) +
    (typeFilter.length !== 3 ? 1 : 0);

  const openCount = sections.reduce((n, s) => n + s.tasks.filter(t => t.status !== 'Done').length, 0);

  const selectStyle = {
    height: 28, padding: '0 8px', border: '1px solid #e5e7eb',
    borderRadius: 6, fontSize: 12, color: '#374151', backgroundColor: '#ffffff', outline: 'none',
  } as const;

  return (
    <div className="p-8">
      <div className="mw-page">
        <div className="flex items-start justify-between mb-5">
          <div>
            <h1 className="page-title">My Work</h1>
            <p className="page-subtitle">
              {openCount === 0 ? 'All clear' : `${openCount} open`}
              <span className="mw-hint"> · press <kbd>n</kbd> to add</span>
            </p>
          </div>

          <div className="flex items-center gap-2">
            {/* The filter bar used to be six permanent dropdowns above the list.
                Filtering is a rare act and the controls were the loudest thing
                on the page, so they moved behind one button that says how many
                are on. */}
            <div className="relative">
              <button
                onClick={() => setFiltersOpen(o => !o)}
                className="mw-chrome-btn"
                aria-expanded={filtersOpen}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                Filter
                {activeFilterCount > 0 && <span className="mw-filter-badge">{activeFilterCount}</span>}
              </button>
              {filtersOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setFiltersOpen(false)} />
                  <div className="mw-popover">
                    <div className="mw-popover-row">
                      <span className="section-label">Due</span>
                      <select value={dueFilter} onChange={e => setDueFilter(e.target.value as DueFilter)} style={selectStyle}>
                        <option value="all">All dates</option>
                        <option value="overdue">Overdue</option>
                        <option value="this-week">This week</option>
                      </select>
                    </div>
                    <div className="mw-popover-row">
                      <span className="section-label">Priority</span>
                      <select value={priorityFilter} onChange={e => setPriorityFilter(e.target.value as PriorityFilter)} style={selectStyle}>
                        <option value="all">All priorities</option>
                        <option value="High">High</option>
                        <option value="Medium">Medium</option>
                        <option value="Low">Low</option>
                      </select>
                    </div>
                    <div className="mw-popover-row">
                      <span className="section-label">Show</span>
                      <div className="flex flex-col gap-1">
                        {[
                          { value: 'tasks', label: 'Tasks' },
                          { value: 'events', label: 'Events' },
                          { value: 'projects', label: 'Projects' },
                        ].map(o => (
                          <label key={o.value} className="mw-checkline">
                            <input
                              type="checkbox"
                              checked={typeFilter.includes(o.value)}
                              onChange={e => setTypeFilter(prev =>
                                e.target.checked ? [...prev, o.value] : prev.filter(v => v !== o.value)
                              )}
                            />
                            {o.label}
                          </label>
                        ))}
                        <span className="mw-note">Events and projects appear on the board and timeline.</span>
                      </div>
                    </div>
                    {viewMode !== 'list' && (
                      <div className="mw-popover-row">
                        <span className="section-label">Done</span>
                        <label className="mw-checkline">
                          <input
                            type="checkbox"
                            checked={showCompletedBoards}
                            onChange={e => setShowCompletedBoards(e.target.checked)}
                          />
                          Show completed
                        </label>
                      </div>
                    )}
                    {activeFilterCount > 0 && (
                      <button
                        className="mw-quiet-btn mt-1"
                        onClick={() => { setDueFilter('all'); setPriorityFilter('all'); setTypeFilter(['tasks', 'events', 'projects']); }}
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>

            <div className="relative">
              <button onClick={() => setViewDropdownOpen(o => !o)} className="mw-chrome-btn">
                {currentView.icon}
                {currentView.label}
                <ChevronDown className="w-3.5 h-3.5 opacity-50" />
              </button>
              {viewDropdownOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setViewDropdownOpen(false)} />
                  <div className="absolute right-0 mt-1 rounded-md py-1 z-50"
                    style={{ width: 140, backgroundColor: '#ffffff', border: '1px solid #e5e7eb', boxShadow: '0 4px 12px rgba(0,0,0,0.08)' }}>
                    {VIEW_OPTIONS.map(v => (
                      <button key={v.key}
                        onClick={() => { setViewMode(v.key); setViewDropdownOpen(false); }}
                        className="w-full text-left flex items-center gap-2 px-3 py-2 hover:bg-gray-50 transition-colors"
                        style={{ fontSize: 13, fontWeight: viewMode === v.key ? 500 : 400, color: '#374151' }}>
                        {v.icon}
                        {v.label}
                        {viewMode === v.key && <span className="ml-auto text-green-500">✓</span>}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {viewMode === 'list' && (
          <TaskListView
            sections={sections}
            onCreate={handleCreate}
            onToggle={handleToggle}
            onOpen={t => setOpenTaskId(t.id)}
            onReorder={handleReorder}
            onMoveToSection={handleMoveToSection}
            selectedId={openTaskId}
            composerRef={composerRef}
          />
        )}
        {viewMode === 'kanban' && (
          <KanbanView items={filteredWorkItems} onStatusChange={handleBoardStatusChange} />
        )}
        {viewMode === 'timeline' && (
          <TimelineView items={filteredWorkItems} />
        )}
      </div>

      <TaskDetailDrawer
        task={openTask}
        parentOptions={parentOptions}
        onClose={() => setOpenTaskId(null)}
        onRename={(id, title) => updateTaskName(id, title)}
        onNotes={(id, notes) => updateTaskNotes(id, notes)}
        onDueDate={(id, due) => updateTaskDueDate(id, due)}
        onMove={handleMoveFromDrawer}
        onDelete={id => { void deleteTask(id); }}
      />
    </div>
  );
}
