import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId, getRequestWithRelations } from '@marketing/lib/db';
import { canChangeStatus } from '@marketing/lib/permissions';
import { createAuditLog } from '@marketing/lib/audit';
import { notifyStatusChanged, notifyRequestCompleted } from '@marketing/lib/notifications';
import { pusherServer } from '@marketing/lib/pusher';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// PATCH /api/requests/[id]/status
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requestId = params.id;

  const existingRows = await sql`
    SELECT r.id, r.status, r."creatorId", r.title, r."requestNumber",
      COALESCE((SELECT json_agg(ra."userId") FROM "RequestAssignee" ra WHERE ra."requestId" = r.id), '[]'::json) AS "assigneeIds"
    FROM "Request" r WHERE r.id = ${requestId}`;
  const existing = existingRows[0] as any;

  if (!existing) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  const body = await request.json();
  const { status: newStatus } = body;

  if (!newStatus) {
    return NextResponse.json({ error: 'Status is required' }, { status: 400 });
  }

  const assigneeIds = (existing.assigneeIds as string[]) || [];

  if (!canChangeStatus(user.role, user.id, existing.creatorId, assigneeIds)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await sql`UPDATE "Request" SET status = ${newStatus}::"Status", "updatedAt" = now() WHERE id = ${requestId}`;

  // Participants to notify (creator + assignees), excluding whoever made the change.
  const participants = [...new Set([existing.creatorId, ...assigneeIds])].filter(
    (id) => id !== user.id
  );

  // The relations read, status-history insert, audit log and notifications are
  // all independent of one another once the status UPDATE has committed.
  const [updated] = await Promise.all([
    getRequestWithRelations(requestId),
    sql`
      INSERT INTO "StatusHistory" (id, "requestId", "userId", "fromStatus", "toStatus")
      VALUES (${newId()}, ${requestId}, ${user.id}, ${existing.status}::"Status", ${newStatus}::"Status")`,
    createAuditLog(user.id, 'STATUS_CHANGE', 'Request', requestId, {
      from: existing.status,
      to: newStatus,
    }),
    (async () => {
      if (newStatus === 'DONE') {
        const tasks: Promise<unknown>[] = [];
        // Dedicated "your request is done" notice for the creator…
        if (existing.creatorId !== user.id) {
          tasks.push(notifyRequestCompleted(requestId, existing.title, existing.creatorId, existing.requestNumber, user.name ?? undefined));
        }
        // …and the generic status update for the remaining participants.
        const rest = participants.filter((id) => id !== existing.creatorId);
        if (rest.length) tasks.push(notifyStatusChanged(requestId, existing.title, newStatus, rest, existing.requestNumber, user.name ?? undefined, existing.status));
        await Promise.all(tasks);
      } else if (participants.length) {
        await notifyStatusChanged(requestId, existing.title, newStatus, participants, existing.requestNumber, user.name ?? undefined, existing.status);
      }
    })(),
  ]);

  try {
    await Promise.all([
      pusherServer.trigger('private-global', 'status-change', { requestId, status: newStatus }),
      pusherServer.trigger(`private-request-${requestId}`, 'status-change', { requestId, status: newStatus }),
    ]);
  } catch (error) {
    console.error('Pusher status-change error:', error);
  }

  return NextResponse.json(updated);
}


