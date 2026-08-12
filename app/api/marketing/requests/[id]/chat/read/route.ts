import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, getRequestAccessInfo } from '@marketing/lib/db';
import { canAccessChat } from '@marketing/lib/permissions';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';

// POST /api/requests/[id]/chat/read — mark every message in this request (that
// the caller didn't send) as read by the caller. Idempotent via the
// (messageId, userId) unique constraint on ChatReadReceipt.
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const info = await getRequestAccessInfo(params.id);
  if (!info) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }
  if (!canAccessChat(user.role, user.id, info.creatorId, info.assigneeIds, info.status as any, info.autoAssignRole as any)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await sql`
    INSERT INTO "ChatReadReceipt" (id, "messageId", "userId")
    SELECT replace(gen_random_uuid()::text, '-', ''), cm.id, ${user.id}
    FROM "ChatMessage" cm
    WHERE cm."requestId" = ${params.id} AND cm."senderId" <> ${user.id}
    ON CONFLICT ("messageId", "userId") DO NOTHING`;

  return NextResponse.json({ success: true });
}
