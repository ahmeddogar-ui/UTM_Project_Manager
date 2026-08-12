import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, getRequestWithRelations } from '@marketing/lib/db';
import { canViewRequest, canEditRequest, canDeleteRequest } from '@marketing/lib/permissions';
import { createAuditLog } from '@marketing/lib/audit';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/requests/[id]
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requestId = params.id;

  const rows = await sql`
    SELECT r.*,
      (SELECT json_build_object('id', c.id, 'name', c.name, 'color', c.color, 'fields', c.fields,
         'autoAssignRole', c."autoAssignRole", 'dueDateLabel', c."dueDateLabel")
         FROM "Category" c WHERE c.id = r."categoryId") AS category,
      (SELECT json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'image', u.image)
         FROM "User" u WHERE u.id = r."creatorId") AS creator,
      COALESCE((
        SELECT json_agg(json_build_object('id', ra.id, 'requestId', ra."requestId", 'userId', ra."userId",
          'user', json_build_object('id', au.id, 'name', au.name, 'email', au.email, 'image', au.image)))
        FROM "RequestAssignee" ra JOIN "User" au ON au.id = ra."userId" WHERE ra."requestId" = r.id
      ), '[]'::json) AS assignees,
      COALESCE((
        SELECT json_agg(json_build_object('id', a.id, 'requestId', a."requestId", 'uploaderId', a."uploaderId",
          'filename', a.filename, 'originalName', a."originalName", 'mimeType', a."mimeType", 'size', a.size,
          'path', a.path, 'createdAt', a."createdAt",
          'uploader', json_build_object('id', up.id, 'name', up.name, 'image', up.image)) ORDER BY a."createdAt" DESC)
        FROM "Attachment" a JOIN "User" up ON up.id = a."uploaderId" WHERE a."requestId" = r.id
      ), '[]'::json) AS attachments,
      COALESCE((
        SELECT json_agg(json_build_object('id', sh.id, 'requestId', sh."requestId", 'userId', sh."userId",
          'fromStatus', sh."fromStatus", 'toStatus', sh."toStatus", 'changedAt', sh."changedAt",
          'user', json_build_object('id', shu.id, 'name', shu.name, 'image', shu.image)) ORDER BY sh."changedAt" DESC)
        FROM "StatusHistory" sh JOIN "User" shu ON shu.id = sh."userId" WHERE sh."requestId" = r.id
      ), '[]'::json) AS "statusHistory",
      json_build_object(
        'chatMessages', (SELECT count(*)::int FROM "ChatMessage" cm WHERE cm."requestId" = r.id),
        'attachments',  (SELECT count(*)::int FROM "Attachment" a2 WHERE a2."requestId" = r.id)
      ) AS "_count"
    FROM "Request" r WHERE r.id = ${requestId}`;
  const req = rows[0] as any;

  if (!req) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  const assigneeIds = (req.assignees as any[]).map((a) => a.userId);
  if (!canViewRequest(user.role, user.id, req.creatorId, assigneeIds, req.status, req.category?.autoAssignRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  return NextResponse.json(req);
}

// PATCH /api/requests/[id]
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requestId = params.id;

  const existingRows = await sql`SELECT "creatorId" FROM "Request" WHERE id = ${requestId}`;
  const existing = existingRows[0] as any;

  if (!existing) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  if (!canEditRequest(user.role, user.id, existing.creatorId)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const { title, description, categoryId, priority, dueDate, customFields } = body;

  const sets: string[] = [];
  const p: any[] = [];
  let i = 1;
  if (title) { sets.push(`title = $${i++}`); p.push(title); }
  if (description) { sets.push(`description = $${i++}`); p.push(description); }
  if (categoryId !== undefined) { sets.push(`"categoryId" = $${i++}`); p.push(categoryId || null); }
  if (priority) { sets.push(`priority = $${i++}::"Priority"`); p.push(priority); }
  if (dueDate !== undefined) { sets.push(`"dueDate" = $${i++}`); p.push(dueDate ? new Date(dueDate) : null); }
  if (customFields !== undefined) { sets.push(`"customFields" = $${i++}::jsonb`); p.push(customFields ? JSON.stringify(customFields) : null); }
  sets.push(`"updatedAt" = now()`);
  await sql.query(`UPDATE "Request" SET ${sets.join(', ')} WHERE id = $${i}`, [...p, requestId]);

  const updated = await getRequestWithRelations(requestId);

  await createAuditLog(user.id, 'UPDATE', 'Request', requestId, body);

  return NextResponse.json(updated);
}

// DELETE /api/requests/[id]
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requestId = params.id;

  const existingRows = await sql`
    SELECT r."creatorId",
      COALESCE((SELECT json_agg(ra."userId") FROM "RequestAssignee" ra WHERE ra."requestId" = r.id), '[]'::json) AS "assigneeIds"
    FROM "Request" r WHERE r.id = ${requestId}`;
  const existing = existingRows[0] as any;

  if (!existing) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  const assigneeIds = (existing.assigneeIds as string[]) || [];

  if (!canDeleteRequest(user.role, user.id, existing.creatorId, assigneeIds)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Children (assignees, attachments, chat, status history) cascade on delete.
  await sql`DELETE FROM "Request" WHERE id = ${requestId}`;
  await createAuditLog(user.id, 'DELETE', 'Request', requestId);

  return NextResponse.json({ success: true });
}
