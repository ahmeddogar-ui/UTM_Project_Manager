import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId } from '@marketing/lib/db';
import { createAuditLog } from '@marketing/lib/audit';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/categories
export async function GET() {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const categories = await sql`SELECT * FROM "Category" WHERE "isActive" = true ORDER BY name ASC`;

  return NextResponse.json(categories);
}

// POST /api/categories
export async function POST(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const body = await request.json();
  const { name, color, description, fields, autoAssignRole, dueDateLabel } = body;

  if (!name) {
    return NextResponse.json({ error: 'Name is required' }, { status: 400 });
  }

  const rows = await sql`
    INSERT INTO "Category" (id, name, color, description, fields, "autoAssignRole", "dueDateLabel", "updatedAt")
    VALUES (${newId()}, ${name}, ${color || '#6366f1'}, ${description ?? null},
            ${fields ? JSON.stringify(fields) : null}::jsonb,
            ${autoAssignRole || null}::"Role", ${dueDateLabel || null}, now())
    RETURNING *`;
  const category = rows[0];

  await createAuditLog(user.id, 'CREATE', 'Category', category.id, { name });

  return NextResponse.json(category, { status: 201 });
}


