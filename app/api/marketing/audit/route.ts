import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql } from '@marketing/lib/db';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/audit
export async function GET(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const page = parseInt(searchParams.get('page') || '1');
  const limit = parseInt(searchParams.get('limit') || '50');
  const action = searchParams.get('action');
  const entityType = searchParams.get('entityType');
  const userId = searchParams.get('userId');

  const conds: string[] = [];
  const p: any[] = [];
  let i = 1;
  if (action) { conds.push(`a.action = $${i++}`); p.push(action); }
  if (entityType) { conds.push(`a."entityType" = $${i++}`); p.push(entityType); }
  if (userId) { conds.push(`a."userId" = $${i++}`); p.push(userId); }
  const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

  const [logs, totalRows] = await Promise.all([
    sql.query(
      `SELECT a.*,
         json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'image', u.image) AS user
       FROM "AuditLog" a LEFT JOIN "User" u ON u.id = a."userId"
       ${whereSql} ORDER BY a."createdAt" DESC LIMIT $${i} OFFSET $${i + 1}`,
      [...p, limit, (page - 1) * limit]
    ),
    sql.query(`SELECT count(*)::int AS n FROM "AuditLog" a ${whereSql}`, p),
  ]);
  const total = (totalRows as any[])[0].n;

  return NextResponse.json({
    logs,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}


