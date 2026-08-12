import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId, getRequestAccessInfo } from '@marketing/lib/db';
import { canAccessChat } from '@marketing/lib/permissions';
import { saveFile, isAllowedFileType, isFileSizeValid } from '@marketing/lib/upload';
import { createAuditLog } from '@marketing/lib/audit';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// POST /api/requests/[id]/attachments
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

    const aid = newId();
    const attRows = await sql`
      INSERT INTO "Attachment" (id, "requestId", "uploaderId", filename, "originalName", "mimeType", size, path)
      VALUES (${aid}, ${requestId}, ${user.id}, ${saved.filename}, ${file.name}, ${saved.mimeType}, ${saved.size}, ${saved.path})
      RETURNING *`;
    const attachment: any = {
      ...(attRows[0] as any),
      uploader: { id: user.id, name: user.name ?? null, image: user.image ?? null },
    };

    await createAuditLog(user.id, 'UPLOAD', 'Attachment', attachment.id, {
      requestId,
      filename: file.name,
    });

    return NextResponse.json(attachment, { status: 201 });
  } catch (error) {
    console.error('Error uploading file:', error);
    return NextResponse.json(
      { error: 'Failed to upload file' },
      { status: 500 }
    );
  }
}


