'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { useApp, isOrgMemberRole } from '@/lib/store';
import { NewEventDrawer } from '@/components/shared/NewEventDrawer';
import { EventsTable, NormalizedEvent } from '@/components/shared/EventsTable';
import { Plus } from 'lucide-react';

export default function BigEventsPage() {
  const router = useRouter();
  const { bigEvents, addEventTab, getVisibleEventIds, currentUserRole, deleteBigEvent, updateBigEvent, eventVisibility, groups } = useApp();

  const visibleEventIds = getVisibleEventIds();
  const visibleEvents = bigEvents.filter(e => visibleEventIds.includes(e.id));

  const [isNewEventOpen, setIsNewEventOpen] = useState(false);

  const normalizedEvents: NormalizedEvent[] = useMemo(() =>
    visibleEvents.map(e => {
      const vis = eventVisibility.find(ev => ev.eventId === e.id);
      return {
        id: e.id,
        name: e.name,
        priority: e.priority,
        owners: e.owners,
        // Groups that OWN the event (relationship 'owner'), resolved to names so
        // they render as avatars in the Owners column, not a count.
        ownerGroups: Object.entries(vis?.groups ?? {})
          .filter(([, access]) => access === 'owner')
          .map(([id]) => ({ id, name: groups.find(g => g.id === id)?.name ?? id })),
        status: e.status,
        startDate: e.startDate,
        endDate: e.endDate,
        startTime: e.startTime,
        endTime: e.endTime,
        collaborators: {
          // Owners are excluded by id where we have one, so that one of two
          // same-named people being an owner no longer hides the other from the
          // collaborator list (BUG-004). Falls back to the name for legacy rows
          // with no person_id.
          people: (vis?.individuals ?? [])
            .filter(p => !(p.id ? (e.ownerIds ?? []).includes(p.id) : e.owners.includes(p.name)))
            .map(p => p.name),
          // Only collaborator groups here; owner groups go in the Owners column.
          groups: Object.entries(vis?.groups ?? {})
            .filter(([, access]) => access === 'collaborator')
            .map(([id]) => ({ id, name: groups.find(g => g.id === id)?.name ?? id })),
        },
      };
    }),
    [visibleEvents, eventVisibility, groups]
  );

  const handleRowClick = (event: NormalizedEvent) => {
    const source = bigEvents.find(e => e.id === event.id);
    if (source) addEventTab(source.id, source.name, 'big');
    router.push(`/big-events/${event.id}`);
  };

  const handleNewEventCreated = (id: string) => {
    const event = bigEvents.find(e => e.id === id);
    if (event) {
      addEventTab(id, event.name, 'big');
      router.push(`/big-events/${id}`);
    }
  };

  return (
    <div className="p-8">
      <div className="max-w-6xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="page-title">Big Events</h1>
            <p className="page-subtitle">{visibleEvents.length} event{visibleEvents.length !== 1 ? 's' : ''}</p>
          </div>
          {isOrgMemberRole(currentUserRole) && (
            <button onClick={() => setIsNewEventOpen(true)} className="btn-primary flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              New Event
            </button>
          )}
        </div>

        <EventsTable
          events={normalizedEvents}
          currentUserRole={currentUserRole}
          onRowClick={handleRowClick}
        />
      </div>


      <NewEventDrawer
        eventType="big"
        isOpen={isNewEventOpen}
        onClose={() => setIsNewEventOpen(false)}
        onCreated={handleNewEventCreated}
      />
    </div>
  );
}
