import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { sendPushToPerson } from '@/lib/push';

// Fires when people are added to an existing group.
//
// Joining a group is not a small event: the group may be an owner or
// collaborator on a dozen events and projects, and membership resolves live, so
// the new member silently gains access to all of it at once. Before this route
// they were told nothing -- work simply appeared on their calendar and in their
// task list with no explanation of where it came from.
//
// ── Why one summary rather than one push per entity ─────────────────────────
//
// Adding someone to a group that touches twelve events would otherwise fire
// twelve notifications in a single burst, which reads as a malfunction and
// trains people to mute the app. One message naming the group and the totals
// carries the same information and costs one interruption.
//
// ── Dedup key ───────────────────────────────────────────────────────────────
//
// Logged against entity_type 'group' with the group's id, so notification_log's
// exactly-once guarantee applies per (person, group). Removing someone and
// re-adding them later notifies again only if the log row is cleared, which
// matches how every other assignment notification behaves.

interface NotifyGroupAddedBody {
  group_id: string;
  person_ids: string[];
}

function isValidBody(body: unknown): body is NotifyGroupAddedBody {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.group_id === 'string' && b.group_id.length > 0 &&
    Array.isArray(b.person_ids) &&
    b.person_ids.every((p) => typeof p === 'string')
  );
}

export async function POST(request: NextRequest) {
  const supabase = createClient();

  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!isValidBody(body)) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }
    if (body.person_ids.length === 0) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    // The client knows who is NEW (it holds the previous membership and diffs
    // it); the server cannot, because the write has already happened. So the
    // list is treated as candidates and intersected with real membership --
    // exactly the pattern notify-assigned uses. A crafted request can at worst
    // re-notify a genuine member of a group the caller can see.
    const { data: memberRows, error: memberError } = await supabase
      .from('group_members')
      .select('person_id')
      .eq('group_id', body.group_id);
    if (memberError) {
      console.error('[notify-group-added] membership read failed:', memberError);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    const actualMembers = new Set(((memberRows ?? []) as { person_id: string }[]).map((r) => r.person_id));
    const recipients = body.person_ids.filter((id) => actualMembers.has(id));
    if (recipients.length === 0) {
      return NextResponse.json({ ok: true, sent: 0 });
    }

    const { data: group } = await supabase
      .from('groups')
      .select('name')
      .eq('id', body.group_id)
      .maybeSingle();
    const groupName = (group as { name?: string } | null)?.name ?? 'a group';

    // What the group is attached to, so the message can say what was gained
    // rather than just "you were added". can_see is honoured -- an unchecked
    // group grants nothing and should not be counted.
    const [eventVis, projectVis, groupTasks] = await Promise.all([
      supabase.from('event_visibility').select('event_id').eq('group_id', body.group_id).eq('can_see', true),
      supabase.from('project_visibility').select('project_id').eq('group_id', body.group_id).eq('can_see', true),
      supabase.from('tasks').select('id').eq('owner_group_id', body.group_id),
    ]);

    const eventCount = eventVis.data?.length ?? 0;
    const projectCount = projectVis.data?.length ?? 0;
    const taskCount = groupTasks.data?.length ?? 0;

    const parts: string[] = [];
    if (eventCount > 0) parts.push(`${eventCount} event${eventCount === 1 ? '' : 's'}`);
    if (projectCount > 0) parts.push(`${projectCount} project${projectCount === 1 ? '' : 's'}`);
    if (taskCount > 0) parts.push(`${taskCount} task${taskCount === 1 ? '' : 's'}`);

    const summary = parts.length > 0
      ? `You now have access to ${parts.join(', ')}.`
      : 'Nothing is assigned to it yet.';

    let sent = 0;
    for (const personId of recipients) {
      const delivered = await sendPushToPerson(
        supabase,
        personId,
        {
          title: `Added to ${groupName}`,
          body: summary,
          url: '/my-work',
        },
        {
          entityType: 'group',
          entityId: body.group_id,
          reason: 'assigned',
        }
      );
      if (delivered) sent += 1;
    }

    return NextResponse.json({ ok: true, sent });
  } catch (error) {
    console.error('[notify-group-added] POST error:', error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
