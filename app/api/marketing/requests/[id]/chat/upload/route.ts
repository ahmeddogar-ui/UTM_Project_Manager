import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId, getRequestAccessInfo } from '@marketing/lib/db';
import { canAccessChat } from '@marketing/lib/permissions';
import { saveFile, isAllowedFileType, isFileSizeValid } from '@marketing/lib/upload';
import { createAuditLog } from '@marketing/lib/audit';
import { notifyFileShared } from '@marketing/lib/notifications';
import { pusherServer } from '@marketing/lib/pusher';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// POST /api/requests/[id]/chat/upload - Upload file as a chat message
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

  const assigneeIds = req.assigneeIds;
  if (!canAccessChat(user.role, user.id, req.creatorId, assigneeIds, req.status as any, req.autoAssignRole as any)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file') as File;
    const caption = (formData.get('caption') as string) || '';

    if (!file) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 });
    }

    if (!isAllowedFileType(file.type)) {
      return NextResponse.json({ error: 'File type not allowed' }, { status: 400 });
    }

    if (!isFileSizeValid(file.size)) {
      return NextResponse.json({ error: 'File too large (max 50MB)' }, { status: 400 });
    }

    const saved = await saveFile(file);

    // Create the FILE chat message
    const mid = newId();
    const msgRows = await sql`
      INSERT INTO "ChatMessage"
        (id, "requestId", "senderId", content, type, "fileName", "fileOriginal", "fileMimeType", "fileSize", "filePath")
      VALUES
        (${mid}, ${requestId}, ${user.id}, ${caption || file.name}, 'FILE'::"MessageType",
         ${saved.filename}, ${file.name}, ${saved.mimeType}, ${saved.size}, ${saved.path})
      RETURNING *`;
    const message: any = {
      ...(msgRows[0] as any),
      sender: { id: user.id, name: user.name ?? null, email: user.email ?? null, image: user.image ?? null },
      mentions: [],
      readReceipts: [],
    };

    // Also create an Attachment record so it shows up in the Attachments tab
    await sql`
      INSERT INTO "Attachment" (id, "requestId", "uploaderId", filename, "originalName", "mimeType", size, path)
      VALUES (${newId()}, ${requestId}, ${user.id}, ${saved.filename}, ${file.name}, ${saved.mimeType}, ${saved.size}, ${saved.path})`;

    await createAuditLog(user.id, 'CHAT_FILE', 'ChatMessage', message.id, {
      requestId,
      filename: file.name,
    });

    // Notify the other participants (creator + assignees) that a file was shared.
    const fileNotifyIds = [...new Set([req.creatorId, ...assigneeIds])].filter(
      (id) => id !== user.id
    );
    if (fileNotifyIds.length) {
      await notifyFileShared(
        requestId,
        req.title,
        user.name || 'Someone',
        fileNotifyIds,
        file.name,
        req.requestNumber
      ).catch((e) => console.error('notifyFileShared error:', e));
    }

    // Broadcast so every participant (including the sender) sees the file message
    // in real time — the chat UI renders new messages from this event.
    try {
      await pusherServer.trigger(`private-request-${requestId}`, 'chat-message', message);
    } catch (error) {
      console.error('Pusher chat-file error:', error);
    }

    return NextResponse.json(message, { status: 201 });
  } catch (error) {
    console.error('Error uploading chat file:', error);
    return NextResponse.json(
      { error: 'Failed to upload file' },
      { status: 500 }
    );
  }
}


