import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql } from '@marketing/lib/db';
import { createAuditLog } from '@marketing/lib/audit';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/users/[id]
export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const currentUser = await getMarketingUser();
  if (!currentUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const urows = await sql`
    SELECT u.id, u.name, u.email, u.image, u.role, u."lastLogin", u."createdAt", u."isActive",
      json_build_object(
        'createdRequests', (SELECT count(*)::int FROM "Request" r WHERE r."creatorId" = u.id),
        'assignments',     (SELECT count(*)::int FROM "RequestAssignee" ra WHERE ra."userId" = u.id)
      ) AS "_count"
    FROM "User" u WHERE u.id = ${params.id}`;
  const user = urows[0];

  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  return NextResponse.json(user);
}

// PATCH /api/users/[id] - Update user role
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const currentUser = await getMarketingUser();
  if (!currentUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (currentUser.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const { role, isActive } = body;

  const sets: string[] = [];
  const p: any[] = [];
  let i = 1;
  if (role) { sets.push(`role = $${i++}::"Role"`); p.push(role); }
  if (isActive !== undefined) { sets.push(`"isActive" = $${i++}`); p.push(isActive); }
  sets.push(`"updatedAt" = now()`);
  const rows = await sql.query(
    `UPDATE "User" SET ${sets.join(', ')} WHERE id = $${i}
     RETURNING id, name, email, image, role, "lastLogin", "createdAt", "isActive"`,
    [...p, params.id]
  );
  const updated = (rows as any[])[0];

  await createAuditLog(currentUser.id, 'UPDATE_USER', 'User', params.id, { role, isActive });

  return NextResponse.json(updated);
}

// DELETE /api/users/[id] - Permanently delete a user and everything they authored.
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const currentUser = await getMarketingUser();
  if (!currentUser) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (currentUser.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (params.id === currentUser.id) {
    return NextResponse.json({ error: 'You cannot delete your own account.' }, { status: 400 });
  }

  const id = params.id;

  // Seven relations cascade automatically (accounts, sessions, notifications,
  // push subs, assignments, mentions, read receipts). The other five RESTRICT,
  // so they must be cleared first, in order:
  //  - delete the requests they created (cascades those requests' children)
  //  - then their messages / uploads / status changes / audit entries that live
  //    on other people's requests
  //  - finally the user row itself.
  await sql`DELETE FROM "Request" WHERE "creatorId" = ${id}`;
  await sql`DELETE FROM "ChatMessage" WHERE "senderId" = ${id}`;
  await sql`DELETE FROM "Attachment" WHERE "uploaderId" = ${id}`;
  await sql`DELETE FROM "StatusHistory" WHERE "userId" = ${id}`;
  await sql`DELETE FROM "AuditLog" WHERE "userId" = ${id}`;
  await sql`DELETE FROM "User" WHERE id = ${id}`;

  await createAuditLog(currentUser.id, 'DELETE_USER', 'User', id);

  return NextResponse.json({ success: true });
}


