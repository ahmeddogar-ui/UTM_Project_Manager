import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId, getRequestWithRelations } from '@marketing/lib/db';
import { hasPermission } from '@marketing/lib/permissions';
import { createAuditLog } from '@marketing/lib/audit';
import { notifyRequestAssigned } from '@marketing/lib/notifications';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// POST /api/requests/[id]/assign
export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }


  if (!hasPermission(user.role, 'assign_request')) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const requestId = params.id;
  const body = await request.json();
  const { assigneeIds } = body;

  if (!assigneeIds || !Array.isArray(assigneeIds)) {
    return NextResponse.json({ error: 'assigneeIds array is required' }, { status: 400 });
  }

  const existingRows = await sql`
    SELECT r.title, r."requestNumber",
      (SELECT c.name FROM "Category" c WHERE c.id = r."categoryId") AS "categoryName",
      COALESCE((SELECT json_agg(ra."userId") FROM "RequestAssignee" ra WHERE ra."requestId" = r.id), '[]'::json) AS "assigneeIds"
    FROM "Request" r WHERE r.id = ${requestId}`;
  const existing = existingRows[0] as any;

  if (!existing) {
    return NextResponse.json({ error: 'Request not found' }, { status: 404 });
  }

  // Remove existing assignments and replace with a single multi-row insert.
  await sql`DELETE FROM "RequestAssignee" WHERE "requestId" = ${requestId}`;

  const ids = assigneeIds as string[];
  if (ids.length) {
    await sql.query(
      `INSERT INTO "RequestAssignee" (id, "requestId", "userId") VALUES ${ids
        .map((_, n) => `($${n * 3 + 1}, $${n * 3 + 2}, $${n * 3 + 3})`)
        .join(', ')}`,
      ids.flatMap((uid) => [newId(), requestId, uid])
    );
  }

  // Notify only the newly-added assignees.
  const existingAssigneeIds = (existing.assigneeIds as string[]) || [];
  const newAssignees = ids.filter((id) => !existingAssigneeIds.includes(id));

  // Audit, notifications and the relations read are independent.
  const [updated] = await Promise.all([
    getRequestWithRelations(requestId),
    createAuditLog(user.id, 'ASSIGN', 'Request', requestId, { assigneeIds }),
    newAssignees.length
      ? notifyRequestAssigned(requestId, existing.title, newAssignees, existing.requestNumber, existing.categoryName)
      : Promise.resolve(),
  ]);

  return NextResponse.json(updated);
}


