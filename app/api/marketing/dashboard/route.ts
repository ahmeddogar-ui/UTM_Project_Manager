import { NextResponse } from 'next/server';
import { getMarketingUser } from '@marketing/lib/identity';
import { sql, REQUEST_WITH_RELATIONS } from '@marketing/lib/db';
import { seesAllRequests } from '@marketing/lib/permissions';
import { purgeExpiredDoneRequests } from '@marketing/lib/cleanup';

// Per-request: resolves the current person from the Supabase session, so it
// must never be statically prerendered.
export const dynamic = 'force-dynamic';


// GET /api/dashboard
export async function GET() {
  const user = await getMarketingUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }


  // Opportunistic cleanup: purge requests that have been DONE past the retention
  // window. Best-effort and won't block the dashboard if it fails.
  await purgeExpiredDoneRequests();

  // Coordinators (Webmaster + Graphic Designer) see all requests; everyone else
  // is scoped to requests they created or are assigned to. Mirrors the visibility
  // rule used by the requests list endpoint and the per-request checks.
  // $1 is user.id (used only when the scoped condition is active).
  const scoped = !seesAllRequests(user.role);
  const baseCond = scoped
    ? `(r."creatorId" = $1 OR EXISTS (SELECT 1 FROM "RequestAssignee" ra WHERE ra."requestId" = r.id AND ra."userId" = $1))`
    : `TRUE`;
  const baseParam: any[] = scoped ? [user.id] : [];

  // All seven queries are independent — issue them in a single concurrent batch
  // (one round-trip's worth of latency instead of two).
  const [
    baseGroups,
    assignedGroups,
    createdGroups,
    upcomingDeadlines,
    overdueRequests,
    recentActivity,
    teamWorkload,
  ] = await Promise.all([
    sql.query(`SELECT status, count(*)::int AS n FROM "Request" r WHERE ${baseCond} GROUP BY status`, baseParam),
    sql.query(`SELECT status, count(*)::int AS n FROM "Request" r WHERE EXISTS (SELECT 1 FROM "RequestAssignee" ra WHERE ra."requestId" = r.id AND ra."userId" = $1) GROUP BY status`, [user.id]),
    sql.query(`SELECT status, count(*)::int AS n FROM "Request" r WHERE r."creatorId" = $1 GROUP BY status`, [user.id]),
    // Upcoming deadlines (next 7 days, not done)
    sql.query(
      `${REQUEST_WITH_RELATIONS} WHERE ${baseCond} AND r.status <> 'DONE'
         AND r."dueDate" >= now() AND r."dueDate" <= now() + interval '7 days'
       ORDER BY r."dueDate" ASC LIMIT 10`,
      baseParam
    ),
    // Overdue requests
    sql.query(
      `${REQUEST_WITH_RELATIONS} WHERE ${baseCond} AND r.status <> 'DONE'
         AND r."dueDate" < now()
       ORDER BY r."dueDate" ASC LIMIT 10`,
      baseParam
    ),
    // Recent activity
    sql`
      SELECT a.*,
        json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'image', u.image) AS user
      FROM "AuditLog" a LEFT JOIN "User" u ON u.id = a."userId"
      ORDER BY a."createdAt" DESC LIMIT 20`,
    // Team workload (active designers + their non-done assignments' statuses)
    sql`
      SELECT u.id, u.name, u.image,
        COALESCE((
          SELECT json_agg(json_build_object('request', json_build_object('status', rq.status)))
          FROM "RequestAssignee" ra JOIN "Request" rq ON rq.id = ra."requestId"
          WHERE ra."userId" = u.id AND rq.status <> 'DONE'
        ), '[]'::json) AS assignments
      FROM "User" u
      WHERE u."isActive" = true AND u.role <> 'ADMIN'`,
  ]);

  const tally = (groups: any[]) => {
    const byStatus: Record<string, number> = {};
    for (const g of groups) byStatus[g.status] = g.n;
    const queue = byStatus.QUEUE || 0;
    const progress = byStatus.IN_PROGRESS || 0;
    const awaiting = byStatus.AWAITING_APPROVAL || 0;
    const done = byStatus.DONE || 0;
    return { queue, progress, awaiting, done, total: queue + progress + awaiting + done };
  };

  const base = tally(baseGroups);
  const assigned = tally(assignedGroups);
  const created = tally(createdGroups);

  const totalRequests = base.total, inQueue = base.queue, inProgress = base.progress, awaitingApproval = base.awaiting, done = base.done;
  const assignedTotal = assigned.total, assignedInQueue = assigned.queue, assignedInProgress = assigned.progress, assignedAwaiting = assigned.awaiting, assignedDone = assigned.done;
  const createdTotal = created.total, createdInQueue = created.queue, createdInProgress = created.progress, createdAwaiting = created.awaiting, createdDone = created.done;

  const workload = (teamWorkload as any[]).map((u) => {
    const a = (u.assignments as any[]) || [];
    return {
      userId: u.id,
      name: u.name || 'Unknown',
      image: u.image,
      inQueue: a.filter((x) => x.request.status === 'QUEUE').length,
      inProgress: a.filter((x) => x.request.status === 'IN_PROGRESS').length,
      awaitingApproval: a.filter((x) => x.request.status === 'AWAITING_APPROVAL').length,
      total: a.length,
    };
  });

  return NextResponse.json({
    totalRequests,
    inQueue,
    inProgress,
    awaitingApproval,
    done,
    myRequests: assignedTotal + createdTotal,
    assignedToMe: {
      total: assignedTotal,
      inQueue: assignedInQueue,
      inProgress: assignedInProgress,
      awaitingApproval: assignedAwaiting,
      done: assignedDone,
      active: assignedTotal - assignedDone,
    },
    createdByMe: {
      total: createdTotal,
      inQueue: createdInQueue,
      inProgress: createdInProgress,
      awaitingApproval: createdAwaiting,
      done: createdDone,
      active: createdTotal - createdDone,
    },
    upcomingDeadlines,
    overdueRequests,
    recentActivity,
    teamWorkload: workload,
  });
}
