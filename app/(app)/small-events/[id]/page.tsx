'use client';

import { useParams, useRouter } from 'next/navigation';
import { useApp, Priority, Person } from '@/lib/store';
import { DrivePickerButton } from '@/components/DrivePickerButton';
import { StatusSelector } from '@/components/shared/StatusSelector';
import { AccessSection } from '@/components/shared/AccessSection';
import { DeleteEntityDialog } from '@/components/shared/DeleteEntityDialog';
import { MarketingRequests } from '@/components/shared/MarketingRequests';
import { AvatarInitials } from '@/components/shared/Avatar';
import { NewTaskDrawer } from '@/components/shared/NewTaskDrawer';
import { TasksTable, NormalizedTask, ddmmyyyyToISO } from '@/components/shared/TasksTable';
import { useState, useRef, useEffect, useMemo } from 'react';
import { ArrowLeft, Plus, ExternalLink, Trash2, X } from 'lucide-react';

function dateToInput(str: string | null): string {
  if (!str) return '';
  if (str.includes('/')) {
    const [d, m, y] = str.split('/');
    return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  }
  return str;
}

function inputToDate(str: string): string | null {
  // <input type="date"> already yields ISO (YYYY-MM-DD) -- start_date/end_date
  // are stored as ISO everywhere now, matching the creation path in
  // NewEventDrawer.tsx and what the reminder cron's date matching assumes.
  // Do not reformat to DD/MM/YYYY here.
  return str || null;
}

const fieldStyle = {
  fontSize: 13, padding: '2px 6px', borderRadius: 4,
  border: '1px solid #e5e7eb', outline: 'none', backgroundColor: '#fff', color: '#374151',
} as const;


export default function SmallEventDetailPage() {
  const params = useParams();
  const router = useRouter();
  const eventId = params.id as string;

  const {
    smallEvents, tasks, people, groups,
    updateTaskStatus, updateTaskOwner, updateTaskOwnerGroup, updateTaskName, updateTaskDueDate,
    deleteTask,
    updateSmallEvent, deleteSmallEvent,
    getVisibleEventIds,
    resources, addResource, deleteResource, refreshResources,
    currentUserRole, currentUserName, canEditEntity, canDeleteEntity,
  } = useApp();

  const event = smallEvents.find(e => e.id === eventId);
  const eventTasks = tasks.filter(t => t.eventId === eventId);
  const eventResources = resources.filter(r => r.eventId === eventId);
  const visibleEventIds = getVisibleEventIds();
  // Matches the RLS write policy, including ownership held through a group.
  const canManageResources = canEditEntity('small', eventId);

  const [isAddTaskOpen, setIsAddTaskOpen] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameValue, setNameValue] = useState('');
  const [addingResource, setAddingResource] = useState(false);
  const [newResourceLabel, setNewResourceLabel] = useState('');
  const [newResourceUrl, setNewResourceUrl] = useState('');

  const normalizedTasks = useMemo<NormalizedTask[]>(() =>
    eventTasks.map(task => ({
      id: task.id,
      name: task.task,
      owners: task.owner ? [task.owner] : [],
      ownerGroup: task.ownerGroup || null,
      dueDate: ddmmyyyyToISO(task.dueDate),
      status: task.status,
      priority: 'Medium' as const,
    })),
    [eventTasks]
  );

  if (!visibleEventIds.includes(eventId)) {
    return (
      <div className="p-8">
        <p style={{ fontSize: 13, color: '#9ca3af' }}>You don&apos;t have permission to view this event.</p>
        <button onClick={() => router.push('/small-events')} className="btn-secondary mt-4">Back to Small Events</button>
      </div>
    );
  }

  if (!event) {
    return (
      <div className="p-8">
        <p style={{ fontSize: 13, color: '#9ca3af' }}>Event not found.</p>
        <button onClick={() => router.push('/small-events')} className="btn-secondary mt-4">Back to Small Events</button>
      </div>
    );
  }

  // Deleting takes the event's tasks with it, so the count is shown before
  // confirming rather than discovered afterwards.
  const handleConfirmDelete = async () => {
    const result = await deleteSmallEvent(eventId);
    if (result.error) return result;
    router.push('/small-events');
    return {};
  };

  const saveName = () => {
    if (nameValue.trim()) updateSmallEvent(eventId, { name: nameValue.trim() });
    setEditingName(false);
  };

  const handleSaveResource = async () => {
    if (!newResourceLabel.trim() || !newResourceUrl.trim()) return;
    const ok = await addResource(eventId, 'small', newResourceLabel.trim(), newResourceUrl.trim());
    if (!ok) return;
    setNewResourceLabel('');
    setNewResourceUrl('');
    setAddingResource(false);
  };

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <button
          onClick={() => router.push('/small-events')}
          className="flex items-center gap-1.5 mb-5 hover:opacity-70 transition-opacity"
          style={{ fontSize: 12, color: '#9ca3af' }}
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Small Events
        </button>

        <div className="flex items-start justify-between">
          <div className="flex-1 min-w-0 mr-4">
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
              <h1
                className="detail-title mb-0.5 cursor-pointer hover:opacity-70 transition-opacity"
                onClick={() => { setNameValue(event.name); setEditingName(true); }}
              >
                {event.name || 'Untitled Event'}
              </h1>
            )}
            <p className="detail-kicker mb-7">Small Event</p>
          </div>
          {/* Deleting is an editor's right now, not an owner's — see
              20260811000001. Editing this event and destroying it stopped being
              the same question. */}
          {canDeleteEntity() && (
            <button onClick={() => setConfirmingDelete(true)} title="Delete event" className="btn-icon mt-1">
              <Trash2 className="w-4 h-4" style={{ color: '#ef4444' }} />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-start gap-8 mb-8 pb-6" style={{ borderBottom: '1px solid #f3f4f6' }}>
          <div>
            <div className="field-label mb-1.5">Priority</div>
            <select
              value={event.priority}
              onChange={e => updateSmallEvent(eventId, { priority: e.target.value as Priority })}
              style={fieldStyle}
            >
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>
          </div>
          <div>
            <AccessSection
              entityId={eventId}
              entityKind="small"
              owners={event.owners}
              ownerIds={event.ownerIds}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">Status</div>
            <StatusSelector status={event.status} onChange={s => updateSmallEvent(eventId, { status: s })} />
          </div>
          <div>
            <div className="field-label mb-1.5">Start</div>
            <input
              type="date"
              value={dateToInput(event.startDate)}
              onChange={e => updateSmallEvent(eventId, { startDate: inputToDate(e.target.value) })}
              style={fieldStyle}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">Start Time</div>
            <input
              type="time"
              value={event.startTime ?? ''}
              onChange={e => updateSmallEvent(eventId, { startTime: e.target.value || null })}
              style={fieldStyle}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">End</div>
            <input
              type="date"
              value={dateToInput(event.endDate)}
              onChange={e => updateSmallEvent(eventId, { endDate: inputToDate(e.target.value) })}
              style={fieldStyle}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">End Time</div>
            <input
              type="time"
              value={event.endTime ?? ''}
              onChange={e => updateSmallEvent(eventId, { endTime: e.target.value || null })}
              style={fieldStyle}
            />
          </div>
          <div>
            <div className="field-label mb-1.5">Resources</div>
            <div className="flex flex-wrap items-center gap-2">
              {eventResources.map(r => (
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
                      editors-only rule as deleting the event. */}
                  {canManageResources && canDeleteEntity() && (
                    <button onClick={() => deleteResource(r.id)}
                      className="opacity-0 group-hover:opacity-100 transition-opacity" title="Remove">
                      <X className="w-3 h-3" style={{ color: '#9ca3af' }} />
                    </button>
                  )}
                </div>
              ))}
              {!canManageResources ? null : addingResource ? (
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
                      if (e.key === 'Enter') handleSaveResource();
                      if (e.key === 'Escape') { setAddingResource(false); setNewResourceLabel(''); setNewResourceUrl(''); }
                    }}
                  />
                  <button onClick={handleSaveResource} style={{ fontSize: 12, color: '#3b82f6' }} className="hover:underline">Add</button>
                  <button onClick={() => { setAddingResource(false); setNewResourceLabel(''); setNewResourceUrl(''); }}
                    className="btn-icon"><X className="w-3 h-3" style={{ color: '#9ca3af' }} /></button>
                </div>
              ) : (
                <button onClick={() => setAddingResource(true)} style={{ fontSize: 12, color: '#3b82f6' }} className="hover:underline">
                  Add link
                </button>
              )}
              {canManageResources && (
                <DrivePickerButton entityType="small_event" entityId={eventId} onSuccess={refreshResources} />
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between mb-3">
          <h2 className="section-heading">
            {event.name ? `${event.name} Tasks` : 'Tasks'}
          </h2>
          <button
            onClick={() => setIsAddTaskOpen(true)}
            className="btn-secondary flex items-center gap-1.5"
            style={{ fontSize: 12, padding: '5px 10px' }}
          >
            <Plus className="w-3.5 h-3.5" />
            Add task
          </button>
        </div>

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
            if (ownerGroup !== null) {
              updateTaskOwnerGroup(task.id, ownerGroup, ownerGroupId);
            } else {
              updateTaskOwner(task.id, owners[0] ?? null, ownerIds[0] ?? null);
            }
          }}
          onDueDateChange={(task, dueDate) => updateTaskDueDate(task.id, dueDate)}
        />

        <MarketingRequests entityType="small_event" entityId={eventId} canManage={canManageResources} />
      </div>

      {confirmingDelete && (
        <DeleteEntityDialog
          entityLabel="event"
          entityName={event.name || 'Untitled Event'}
          childCount={eventTasks.length}
          onCancel={() => setConfirmingDelete(false)}
          onConfirm={handleConfirmDelete}
        />
      )}

      <NewTaskDrawer
        isOpen={isAddTaskOpen}
        onClose={() => setIsAddTaskOpen(false)}
        defaultEventId={eventId}
        hideEventPicker
      />
    </div>
  );
}
