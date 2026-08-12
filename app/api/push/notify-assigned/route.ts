import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { notifyEntityCreated } from '@/lib/push';

// Fires when people are added to something -- a task's owner changing, or an
// owner/collaborator being added to an event or project. That is the moment
// work actually lands on someone, and before this route existed it sent
// nothing: notify-created only fires at creation, so anyone added afterwards
// was never told.
//
// ── Why the caller passes person_ids, and why they are still verified ────────
//
// Only the client knows which people are NEW -- it holds the previous list and
// computes the diff. The server cannot: by the time this route runs, the write
// has already happened, so the old state is gone.
//
// Trusting that list outright would be a spam vector: anyone could POST
// arbitrary person_ids and push a notification to the whole club. So the ids
// are treated as CANDIDATES and intersected with get_creation_recipients(),
// which resolves who genuinely has owner/collaborator access to that entity
// right now. Anyone not actually on the entity is dropped.
//
// The worst a crafted request can do, then, is re-notify someone who really is
// assigned -- and notification_log's exactly-once guarantee means even that
// lands at most once.

const ENTITY_TYPES = ['project', 'subproject', 'task', 'big_event', 'small_event'] as const;
type EntityType = (typeof ENTITY_TYPES)[number];

interface NotifyAssignedBody {
  entity_type: EntityType;
  entity_id: string;
  person_ids: string[];
  title: string;
  body: string;
  url: string;
}

function isValidBody(body: unknown): body is NotifyAssignedBody {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.entity_type === 'string' &&
    (ENTITY_TYPES as readonly string[]).includes(b.entity_type) &&
    typeof b.entity_id === 'string' && b.entity_id.length > 0 &&
    Array.isArray(b.person_ids) &&
    b.person_ids.every((p) => typeof p === 'string') &&
    typeof b.title === 'string' && b.title.length > 0 &&
    typeof b.body === 'string' &&
    typeof b.url === 'string'
  );
}

async function resolvePersonId(supabase: ReturnType<typeof createClient>): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: person } = await supabase
    .from('people')
    .select('id')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  return person?.id ?? null;
}

export async function POST(request: NextRequest) {
  const supabase = createClient();

  try {
    // Always from the session, never the body, so a client can't spoof who is
    // excluded from their own notification.
    const actorPersonId = await resolvePersonId(supabase);
    if (!actorPersonId) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!isValidBody(body)) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }

    // Who actually has access to this entity right now. Bypasses RLS -- the
    // person doing the assigning frequently cannot see the assignee's rows
    // under their own session.
    const { data: recipientRows, error: recipientError } = await supabase.rpc('get_creation_recipients', {
      p_entity_type: body.entity_type,
      p_entity_id: body.entity_id,
    });
    if (recipientError) {
      console.error('[notify-assigned] get_creation_recipients failed:', recipientError);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    const rows = (recipientRows as { person_id: string; relationship: string }[] | null) ?? [];

    // Keep only people the caller actually named. This intersection is what
    // makes the client-supplied list safe: anyone not genuinely on the entity
    // is dropped, so a crafted request cannot notify arbitrary people.
    const candidates = new Set(body.person_ids);
    const onEntity = rows.map((r) => r.person_id).filter((id) => candidates.has(id));

    // Then each person's own preference decides -- plus the admin kill switch,
    // which can only subtract. See 20260716000006.
    const { data: wantingRows, error: wantingError } = await supabase.rpc('people_wanting_notification', {
      p_person_ids: onEntity,
      p_entity_type: body.entity_type,
      p_reason: 'assigned',
    });
    if (wantingError) {
      console.error('[notify-assigned] people_wanting_notification failed:', wantingError);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    const allowed = ((wantingRows as { person_id: string }[] | null) ?? []).map((r) => r.person_id);

    // Everyone genuinely on the entity now -- used to clear 'assigned' log rows
    // for people who have been removed, so that re-adding them later notifies
    // again instead of being deduped into silence.
    const currentPersonIds = rows.map((r) => r.person_id);
    const { error: clearError } = await supabase.rpc('clear_stale_assignment_log', {
      p_entity_type: body.entity_type,
      p_entity_id: body.entity_id,
      p_current_person_ids: currentPersonIds,
    });
    if (clearError) {
      // Not fatal -- worst case someone misses a re-assignment ping.
      console.error('[notify-assigned] clear_stale_assignment_log failed:', clearError);
    }

    if (allowed.length === 0) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    await notifyEntityCreated(supabase, {
      entityType: body.entity_type,
      entityId: body.entity_id,
      recipientPersonIds: allowed,
      actorPersonId,
      title: body.title,
      body: body.body,
      url: body.url,
      reason: 'assigned',
    });

    return NextResponse.json({ ok: true, sent: allowed.length });
  } catch (error) {
    console.error('[notify-assigned] POST error:', error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
