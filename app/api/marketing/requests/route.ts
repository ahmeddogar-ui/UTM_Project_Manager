import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, newId, REQUEST_WITH_RELATIONS, getRequestWithRelations } from '@marketing/lib/db';
import { createAuditLog } from '@marketing/lib/audit';
import { getNextRequestNumber } from '@marketing/lib/utils';
import { notifyRequestAssigned } from '@marketing/lib/notifications';
import { seesAllRequests } from '@marketing/lib/permissions';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/requests - List requests with filtering and pagination
export async function GET(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);

  const status = searchParams.get('status');
  const priority = searchParams.get('priority');
  const assignee = searchParams.get('assignee');
  const category = searchParams.get('category');
  const creator = searchParams.get('creator');
  const dateFrom = searchParams.get('dateFrom');
  const dateTo = searchParams.get('dateTo');
  const search = searchParams.get('search');
  const page = parseInt(searchParams.get('page') || '1');
  const limit = parseInt(searchParams.get('limit') || '50');

  const conds: string[] = [];
  const p: any[] = [];
  let i = 1;

  // Role-based visibility:
  //  • Webmaster (ADMIN) and Graphic Designer (coordinators) see everything.
  //  • Social Media Manager additionally sees Posts/Reels (categories that
  //    auto-assign to DESIGNER/CONTENT_CREATOR) once they reach Awaiting Approval.
  //  • Everyone else sees only what they created or are assigned to.
  if (!seesAllRequests(user.role)) {
    const mine = `r."creatorId" = $${i} OR EXISTS (SELECT 1 FROM "RequestAssignee" ra WHERE ra."requestId" = r.id AND ra."userId" = $${i})`;
    if (user.role === 'SOCIAL_MEDIA_MANAGER') {
      conds.push(`(${mine} OR (r.status = 'AWAITING_APPROVAL'::"Status" AND EXISTS (SELECT 1 FROM "Category" c WHERE c.id = r."categoryId" AND c."autoAssignRole" IN ('DESIGNER'::"Role", 'CONTENT_CREATOR'::"Role"))))`);
    } else {
      conds.push(`(${mine})`);
    }
    p.push(user.id); i++;
  }
  if (status) { conds.push(`r.status = $${i++}::"Status"`); p.push(status); }
  if (priority) { conds.push(`r.priority = $${i++}::"Priority"`); p.push(priority); }
  if (category) { conds.push(`r."categoryId" = $${i++}`); p.push(category); }
  if (creator) { conds.push(`r."creatorId" = $${i++}`); p.push(creator); }
  if (assignee) { conds.push(`EXISTS (SELECT 1 FROM "RequestAssignee" ra WHERE ra."requestId" = r.id AND ra."userId" = $${i++})`); p.push(assignee); }
  if (dateFrom) { conds.push(`r."dueDate" >= $${i++}`); p.push(new Date(dateFrom)); }
  if (dateTo) { conds.push(`r."dueDate" <= $${i++}`); p.push(new Date(dateTo)); }
  if (search) { conds.push(`(r.title ILIKE $${i} OR r.description ILIKE $${i} OR r."requestNumber" ILIKE $${i})`); p.push(`%${search}%`); i++; }
  const whereSql = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

  const [requests, totalRows] = await Promise.all([
    sql.query(
      `${REQUEST_WITH_RELATIONS} ${whereSql} ORDER BY r."createdAt" DESC LIMIT $${i} OFFSET $${i + 1}`,
      [...p, limit, (page - 1) * limit]
    ),
    sql.query(`SELECT count(*)::int AS n FROM "Request" r ${whereSql}`, p),
  ]);
  const total = (totalRows as any[])[0].n;

  // Per-user unread chat counts for the returned requests (messages not sent by
  // the caller and without a read receipt from them).
  const ids = (requests as any[]).map((r) => r.id);
  if (ids.length) {
    const unreadRows = await sql.query(
      `SELECT cm."requestId" AS rid, count(*)::int AS n
         FROM "ChatMessage" cm
        WHERE cm."senderId" <> $1
          AND cm."requestId" = ANY($2::text[])
          AND NOT EXISTS (
            SELECT 1 FROM "ChatReadReceipt" rr
             WHERE rr."messageId" = cm.id AND rr."userId" = $1
          )
        GROUP BY cm."requestId"`,
      [user.id, ids]
    );
    const unread = new Map((unreadRows as any[]).map((r) => [r.rid, r.n]));
    for (const r of requests as any[]) r.unreadCount = unread.get(r.id) || 0;
  }

  return NextResponse.json({
    requests,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}

// POST /api/requests - Create a new request
export async function POST(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }


  try {
    const body = await request.json();
    const { title, description, categoryId, priority, dueDate, customFields } = body;

    if (!title) {
      return NextResponse.json(
        { error: 'Title is required' },
        { status: 400 }
      );
    }

    // Assignment is automatic — the creator does not pick assignees. Everyone
    // with the category's configured auto-assign role is assigned to the request.
    let ids: string[] = [];
    let categoryName: string | undefined;
    if (categoryId) {
      const catRows = await sql`SELECT name, "autoAssignRole" FROM "Category" WHERE id = ${categoryId}`;
      const role = (catRows[0] as any)?.autoAssignRole;
      categoryName = (catRows[0] as any)?.name;
      if (role) {
        const assignees = await sql`
          SELECT id FROM "User" WHERE role = ${role}::"Role" AND "isActive" = true`;
        ids = (assignees as any[]).map((u) => u.id);
      }
    }

    const requestNumber = await getNextRequestNumber();

    const id = newId();
    await sql`
      INSERT INTO "Request"
        (id, "requestNumber", title, description, "categoryId", priority, status, "creatorId", "dueDate", "customFields", "updatedAt")
      VALUES
        (${id}, ${requestNumber}, ${title}, ${description || ''}, ${categoryId || null},
         ${priority || 'MEDIUM'}::"Priority", 'QUEUE'::"Status", ${user.id},
         ${dueDate ? new Date(dueDate) : null},
         ${customFields ? JSON.stringify(customFields) : null}::jsonb, now())`;

    // Assignees (single multi-row insert) and the initial status-history row are
    // independent of each other and only require the Request row to exist.
    await Promise.all([
      ids.length
        ? sql.query(
            `INSERT INTO "RequestAssignee" (id, "requestId", "userId") VALUES ${ids
              .map((_, n) => `($${n * 3 + 1}, $${n * 3 + 2}, $${n * 3 + 3})`)
              .join(', ')}`,
            ids.flatMap((uid) => [newId(), id, uid])
          )
        : Promise.resolve(),
      sql`
        INSERT INTO "StatusHistory" (id, "requestId", "userId", "toStatus")
        VALUES (${newId()}, ${id}, ${user.id}, 'QUEUE'::"Status")`,
    ]);

    // The relations read, audit log and assignee notifications are all
    // independent — run them concurrently.
    const [newRequest] = await Promise.all([
      getRequestWithRelations(id),
      createAuditLog(user.id, 'CREATE', 'Request', id, { title, requestNumber }),
      ids.length ? notifyRequestAssigned(id, title, ids, requestNumber, categoryName) : Promise.resolve(),
    ]);

    return NextResponse.json(newRequest, { status: 201 });
  } catch (error) {
    console.error('Error creating request:', error);
    return NextResponse.json(
      { error: 'Failed to create request' },
      { status: 500 }
    );
  }
}


