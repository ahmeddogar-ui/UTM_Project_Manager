import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql } from '@marketing/lib/db';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/notifications
export async function GET() {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }


  const notifications = await sql`
    SELECT * FROM "Notification" WHERE "userId" = ${user.id}
    ORDER BY "createdAt" DESC LIMIT 50`;

  const unreadRows = await sql`
    SELECT count(*)::int AS n FROM "Notification" WHERE "userId" = ${user.id} AND "isRead" = false`;
  const unreadCount = (unreadRows as any[])[0].n;

  return NextResponse.json({ notifications, unreadCount });
}

// PATCH /api/notifications - Mark as read
export async function PATCH(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json();
  const { notificationIds, markAllRead } = body;

  if (markAllRead) {
    await sql`UPDATE "Notification" SET "isRead" = true WHERE "userId" = ${user.id} AND "isRead" = false`;
  } else if (notificationIds?.length) {
    await sql.query(
      `UPDATE "Notification" SET "isRead" = true WHERE "userId" = $1 AND id = ANY($2)`,
      [user.id, notificationIds]
    );
  }

  return NextResponse.json({ success: true });
}


