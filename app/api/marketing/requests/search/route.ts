import { NextRequest, NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, REQUEST_WITH_RELATIONS } from '@marketing/lib/db';
import { seesAllRequests } from '@marketing/lib/permissions';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/requests/search
export async function GET(request: NextRequest) {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q');

  if (!q || q.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const like = `%${q}%`;
  // Coordinators (Webmaster + Graphic Designer) search across all requests;
  // everyone else is scoped to requests they created or are assigned to.
  const scoped = !seesAllRequests(user.role);

  // Requests matching the query (respecting visibility).
  const reqConds = [`(r.title ILIKE $1 OR r.description ILIKE $1 OR r."requestNumber" ILIKE $1)`];
  const reqP: any[] = [like];
  if (scoped) {
    reqConds.push(`(r."creatorId" = $2 OR EXISTS (SELECT 1 FROM "RequestAssignee" ra WHERE ra."requestId" = r.id AND ra."userId" = $2))`);
    reqP.push(user.id);
  }
  const requests = await sql.query(
    `${REQUEST_WITH_RELATIONS} WHERE ${reqConds.join(' AND ')} ORDER BY r."updatedAt" DESC LIMIT 20`,
    reqP
  );

  // Chat messages matching the query (respecting visibility on the request).
  const chatConds = [`cm.content ILIKE $1`];
  const chatP: any[] = [like];
  if (scoped) {
    chatConds.push(`(r."creatorId" = $2 OR EXISTS (SELECT 1 FROM "RequestAssignee" ra WHERE ra."requestId" = r.id AND ra."userId" = $2))`);
    chatP.push(user.id);
  }
  const chatResults = await sql.query(
    `SELECT cm.*,
       json_build_object('id', r.id, 'title', r.title, 'requestNumber', r."requestNumber") AS request,
       json_build_object('id', s.id, 'name', s.name, 'image', s.image) AS sender
     FROM "ChatMessage" cm
     JOIN "Request" r ON r.id = cm."requestId"
     JOIN "User" s ON s.id = cm."senderId"
     WHERE ${chatConds.join(' AND ')}
     ORDER BY cm."createdAt" DESC LIMIT 10`,
    chatP
  );

  return NextResponse.json({ requests, chatResults });
}
