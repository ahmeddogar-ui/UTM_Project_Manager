import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { getRequestAccessInfo } from '@marketing/lib/db';
import { canAccessChat } from '@marketing/lib/permissions';
import { pusherServer } from '@marketing/lib/pusher';

// Pusher private-channel authorization.
//
// Every realtime channel is now `private-*`, which means pusher-js will not let a
// client subscribe until this endpoint signs the subscription. That signature is
// what the old public channels lacked: previously anyone holding the (public)
// Pusher key could subscribe to `request-<id>` or `user-<id>` and stream chat and
// notifications they had no right to see. Now the same permission checks the REST
// routes use gate the realtime path too.
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Pusher posts socket_id + channel_name as form fields.
  const form = await request.formData();
  const socketId = String(form.get('socket_id') ?? '');
  const channel = String(form.get('channel_name') ?? '');
  if (!socketId || !channel) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  const authorize = async () =>
    NextResponse.json(await pusherServer.authorizeChannel(socketId, channel));

  // private-global: org-wide status broadcasts. Any signed-in marketing user may
  // listen — it carries only "a request changed status", no request content.
  if (channel === 'private-global') {
    return authorize();
  }

  // private-user-<id>: your own notification stream, and only your own.
  if (channel === `private-user-${user.id}`) {
    return authorize();
  }

  // private-request-<id>: the request's chat/typing/status stream. Gated by the
  // same canAccessChat rule as GET/POST on that request.
  const reqMatch = channel.match(/^private-request-(.+)$/);
  if (reqMatch) {
    const requestId = reqMatch[1];
    const info = await getRequestAccessInfo(requestId);
    if (!info) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (!canAccessChat(user.role, user.id, info.creatorId, info.assigneeIds, info.status as any, info.autoAssignRole as any)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    return authorize();
  }

  // Anything else — including another user's private-user-* channel — is denied.
  return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
}
