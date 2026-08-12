import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, getRequestAccessInfo } from '@marketing/lib/db';
import { canViewRequest } from '@marketing/lib/permissions';
import { getPresignedUrl } from '@marketing/lib/upload';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


export async function GET(
  request: NextRequest,
  { params }: { params: { filename: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { filename } = params;

  // Find which request this file belongs to. A file may have been uploaded as a
  // request attachment ("Attachment".filename) or shared in chat
  // ("ChatMessage"."fileName"); check both. Without this an authenticated user
  // could fetch any file by guessing its name (IDOR).
  const owners = await sql`
    SELECT "requestId" FROM "Attachment" WHERE filename = ${filename}
    UNION
    SELECT "requestId" FROM "ChatMessage" WHERE "fileName" = ${filename}`;
  const requestId = (owners[0] as any)?.requestId as string | undefined;

  if (!requestId) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }

  const info = await getRequestAccessInfo(requestId);
  if (!info) {
    return NextResponse.json({ error: 'File not found' }, { status: 404 });
  }

  if (
    !canViewRequest(
      user.role,
      user.id,
      info.creatorId,
      info.assigneeIds,
      info.status as any,
      info.autoAssignRole as any
    )
  ) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    // Presigned URL valid for 1 hour, then redirect the browser to it.
    const url = await getPresignedUrl(filename, 3600);
    return NextResponse.redirect(url);
  } catch (error) {
    console.error('Failed to generate presigned URL:', error);
    return NextResponse.json({ error: 'Failed to generate file URL' }, { status: 500 });
  }
}
