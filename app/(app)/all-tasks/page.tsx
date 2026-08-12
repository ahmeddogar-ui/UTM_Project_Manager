'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/lib/store';
import { NewTaskDrawer } from '@/components/shared/NewTaskDrawer';
import { TasksTable, NormalizedTask, ddmmyyyyToISO } from '@/components/shared/TasksTable';
import { Plus } from 'lucide-react';

export default function AllTasksPage() {
  const router = useRouter();
  const {
    tasks, smallEvents, bigEvents, people, groups, projects,
    updateTaskStatus, updateTaskName, updateTaskOwner, updateTaskOwnerGroup, updateTaskDueDate, deleteTask,
    addEventTab, getVisibleEventIds, getVisibleProjectIds,
  } = useApp();

  const [isNewTaskOpen, setIsNewTaskOpen] = useState(false);

  const visibleEventIds = getVisibleEventIds();
  const visibleProjectIds = getVisibleProjectIds();

  const getEventName = (eventId: string) =>
    smallEvents.find(e => e.id === eventId)?.name || bigEvents.find(e => e.id === eventId)?.name || eventId;

  const getEventType = (eventId: string): 'big' | 'small' =>
    smallEvents.find(e => e.id === eventId) ? 'small' : 'big';

  const getProjectName = (projectId: string) =>
    projects.find(p => p.id === projectId)?.name || projectId;

  const eventOptions = useMemo(() => {
    const evtOpts = [
      ...smallEvents.filter(e => visibleEventIds.includes(e.id)),
      ...bigEvents.filter(e => visibleEventIds.includes(e.id)),
    ].map(e => ({ value: e.id, label: e.name }));

    const projOpts = projects
      .filter(p => visibleProjectIds.includes(p.id))
      .map(p => ({ value: p.id, label: p.name }));

    return [...evtOpts, ...projOpts];
  }, [smallEvents, bigEvents, projects, visibleEventIds, visibleProjectIds]);

  const normalizedTasks = useMemo<NormalizedTask[]>(() =>
    tasks
      .filter(t => {
        if (t.eventId) return visibleEventIds.includes(t.eventId);
        if (t.projectId) return visibleProjectIds.includes(t.projectId);
        return false;
      })
      .map(t => ({
        id: t.id,
        name: t.task,
        owners: t.owner ? [t.owner] : [],
        ownerGroup: t.ownerGroup ?? null,
        dueDate: ddmmyyyyToISO(t.dueDate),
        status: t.status,
        eventId: t.eventId ?? t.projectId ?? '',
        eventName: t.eventId ? getEventName(t.eventId) : (t.projectId ? getProjectName(t.projectId) : ''),
      })),
    [tasks, visibleEventIds, visibleProjectIds, smallEvents, bigEvents, projects]
  );

  const handleEventClick = (task: NormalizedTask) => {
    if (!task.eventId) return;
    if (task.eventId.startsWith('P-')) {
      router.push(`/projects/${task.eventId}`);
    } else {
      const eventType = getEventType(task.eventId);
      addEventTab(task.eventId, getEventName(task.eventId), eventType);
      router.push(`/${eventType === 'big' ? 'big-events' : 'small-events'}/${task.eventId}`);
    }
  };

  const handleToggleComplete = (task: NormalizedTask) => {
    updateTaskStatus(task.id, task.status === 'Done' ? 'Not started' : 'Done');
  };

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="page-title">All Tasks</h1>
            <p className="page-subtitle">{normalizedTasks.length} task{normalizedTasks.length !== 1 ? 's' : ''}</p>
          </div>
          <button onClick={() => setIsNewTaskOpen(true)} className="btn-primary flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            New Task
          </button>
        </div>

        <TasksTable
          tasks={normalizedTasks}
          people={people}
          groups={groups}
          ownerMode="single-or-group"
          eventOptions={eventOptions}
          onToggleComplete={handleToggleComplete}
          onStatusChange={(task, s) => updateTaskStatus(task.id, s)}
          onDelete={(task) => deleteTask(task.id)}
          onEventClick={handleEventClick}
          onNameChange={(task, name) => updateTaskName(task.id, name)}
          onOwnerChange={(task, owners, ownerGroup, ownerIds, ownerGroupId) => {
            if (ownerGroup !== null) updateTaskOwnerGroup(task.id, ownerGroup, ownerGroupId);
            else updateTaskOwner(task.id, owners[0] ?? null, ownerIds[0] ?? null);
          }}
          onDueDateChange={(task, dueDate) => updateTaskDueDate(task.id, dueDate)}
          showEventColumn={true}
          showPriorityFilter={false}
        />
      </div>

      <NewTaskDrawer isOpen={isNewTaskOpen} onClose={() => setIsNewTaskOpen(false)} />
    </div>
  );
}
