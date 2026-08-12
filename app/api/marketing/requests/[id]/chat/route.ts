import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId, getRequestAccessInfo } from '@marketing/lib/db';
import { canAccessChat } from '@marketing/lib/permissions';
import { createAuditLog } from '@marketing/lib/audit';
import { notifyNewComment, notifyMentioned } from '@marketing/lib/notifications';
import { pusherServer } from '@marketing/lib/pusher';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';

// Selects a ChatMessage with sender, mentions[].user and readReceipts — the shape
// the chat UI expects. Append a WHERE and ORDER BY, run via sql.query(..., params).
const MESSAGE_SELECT = `
  SELECT cm.*,
    json_build_object('id', s.id, 'name', s.name, 'email', s.email, 'image', s.image) AS sender,
    COALESCE((
      SELECT json_agg(json_build_object('id', m.id, 'messageId', m."messageId", 'userId', m."userId",
        'user', json_build_object('id', mu.id, 'name', mu.name)))
      FROM "Mention" m JOIN "User" mu ON mu.id = m."userId" WHERE m."messageId" = cm.id
    ), '[]'::json) AS mentions,
    COALESCE((
      SELECT json_agg(json_build_object('userId', rr."userId", 'readAt', rr."readAt"))
      FROM "ChatReadReceipt" rr WHERE rr."messageId" = cm.id
    ), '[]'::json) AS "readReceipts"
  FROM "ChatMessage" cm
  JOIN "User" s ON s.id = cm."senderId"
`;

// GET /api/requests/[id]/chat
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requestId = params.id;

  const req = await getRequestAccessInfo(requestId);
  if (!req) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  const assigneeIds = (req.assigneeIds as string[]) || [];
  if (!canAccessChat(user.role, user.id, req.creatorId, assigneeIds, req.status as any, req.autoAssignRole as any)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const messages = await sql.query(
    `${MESSAGE_SELECT} WHERE cm."requestId" = $1 ORDER BY cm."createdAt" ASC`,
    [requestId]
  );

  return NextResponse.json(messages);
}

// POST /api/requests/[id]/chat
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requestId = params.id;

  const req = await getRequestAccessInfo(requestId);
  if (!req) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  const assigneeIds = (req.assigneeIds as string[]) || [];
  if (!canAccessChat(user.role, user.id, req.creatorId, assigneeIds, req.status as any, req.autoAssignRole as any)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const { content, type = 'TEXT', mentionIds = [] } = body;

  if (!content) {
    return NextResponse.json({ error: 'Content is required' }, { status: 400 });
  }

  const mids = mentionIds as string[];
  const mid = newId();
  await sql`
    INSERT INTO "ChatMessage" (id, "requestId", "senderId", content, type)
    VALUES (${mid}, ${requestId}, ${user.id}, ${content}, ${type}::"MessageType")`;

  if (mids.length) {
    await sql.query(
      `INSERT INTO "Mention" (id, "messageId", "userId") VALUES ${mids
        .map((_, n) => `($${n * 3 + 1}, $${n * 3 + 2}, $${n * 3 + 3})`)
        .join(', ')}`,
      mids.flatMap((uid) => [newId(), mid, uid])
    );
  }

  const msgRows = await sql.query(`${MESSAGE_SELECT} WHERE cm.id = $1`, [mid]);
  const message = (msgRows as any[])[0];

  // Notify participants (except sender). Mentioned users get a mention
  // notification instead of the general "new comment" one.
  const uniqueParticipants = [
    ...new Set([req.creatorId, ...assigneeIds].filter((id) => id !== user.id)),
  ];
  const generalNotifyIds = uniqueParticipants.filter((id) => !mids.includes(id));

  // Audit, both notification fan-outs and the Pusher broadcast are independent.
  await Promise.all([
    createAuditLog(user.id, 'CHAT_MESSAGE', 'ChatMessage', message.id, { requestId }),
    generalNotifyIds.length
      ? notifyNewComment(requestId, req.title, user.name || 'Someone', generalNotifyIds, content, req.requestNumber)
      : Promise.resolve(),
    mids.length
      ? notifyMentioned(requestId, req.title, user.name || 'Someone', mids, content, req.requestNumber)
      : Promise.resolve(),
    pusherServer
      .trigger(`private-request-${requestId}`, 'chat-message', message)
      .catch((error) => console.error('Pusher error:', error)),
  ]);

  return NextResponse.json(message, { status: 201 });
}
