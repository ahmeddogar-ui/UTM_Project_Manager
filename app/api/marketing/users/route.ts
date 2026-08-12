import { NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql } from '@marketing/lib/db';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/users
export async function GET() {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const currentUser = user;
  // Non-admins only need the roster for assignee pickers, mentions and filter
  // dropdowns — no email/lastLogin/createdAt PII. Admins get the full set for
  // the user-management page.
  const users = currentUser.role === 'ADMIN'
    ? await sql.query(`SELECT id, name, email, image, role, "lastLogin", "createdAt", "isActive" FROM "User" ORDER BY name ASC`, [])
    : await sql.query(`SELECT id, name, image, role, "isActive" FROM "User" WHERE "isActive" = true ORDER BY name ASC`, []);

  return NextResponse.json(users);
}


