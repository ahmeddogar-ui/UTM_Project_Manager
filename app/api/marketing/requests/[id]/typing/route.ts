import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { getRequestAccessInfo } from '@marketing/lib/db';
import { canAccessChat } from '@marketing/lib/permissions';
import { pusherServer } from '@marketing/lib/pusher';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { isTyping } = await request.json();
  const requestId = params.id;

  const info = await getRequestAccessInfo(requestId);
  if (!info) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }
  if (!canAccessChat(user.role, user.id, info.creatorId, info.assigneeIds, info.status as any, info.autoAssignRole as any)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    if (isTyping) {
      await pusherServer.trigger(`private-request-${requestId}`, 'typing', {
        userId: user.id,
        userName: user.name,
        requestId,
      });
    } else {
      await pusherServer.trigger(`private-request-${requestId}`, 'stop-typing', {
        userId: user.id,
        userName: user.name,
        requestId,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Pusher typing error:', error);
    return NextResponse.json({ error: 'Failed to trigger typing' }, { status: 500 });
  }
}


