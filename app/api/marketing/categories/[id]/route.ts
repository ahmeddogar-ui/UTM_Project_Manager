import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql } from '@marketing/lib/db';
import { createAuditLog } from '@marketing/lib/audit';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// PATCH /api/categories/[id]
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const { name, color, description, isActive, fields, autoAssignRole, dueDateLabel } = body;

  const sets: string[] = [];
  const p: any[] = [];
  let i = 1;
  if (name) { sets.push(`name = $${i++}`); p.push(name); }
  if (color) { sets.push(`color = $${i++}`); p.push(color); }
  if (description !== undefined) { sets.push(`description = $${i++}`); p.push(description); }
  if (isActive !== undefined) { sets.push(`"isActive" = $${i++}`); p.push(isActive); }
  if (fields !== undefined) { sets.push(`fields = $${i++}::jsonb`); p.push(fields ? JSON.stringify(fields) : null); }
  // Empty string from the "None" option clears the auto-assignment.
  if (autoAssignRole !== undefined) { sets.push(`"autoAssignRole" = $${i++}::"Role"`); p.push(autoAssignRole || null); }
  if (dueDateLabel !== undefined) { sets.push(`"dueDateLabel" = $${i++}`); p.push(dueDateLabel || null); }
  sets.push(`"updatedAt" = now()`);
  const rows = await sql.query(
    `UPDATE "Category" SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
    [...p, params.id]
  );
  const updated = (rows as any[])[0];

  await createAuditLog(user.id, 'UPDATE', 'Category', params.id, body);

  return NextResponse.json(updated);
}

// DELETE /api/categories/[id]
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Soft delete
  await sql`UPDATE "Category" SET "isActive" = false, "updatedAt" = now() WHERE id = ${params.id}`;

  await createAuditLog(user.id, 'DELETE', 'Category', params.id);

  return NextResponse.json({ success: true });
}


