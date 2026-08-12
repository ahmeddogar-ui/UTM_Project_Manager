import { sql } from './db';

// Requests are kept for this many days after they're marked DONE, then purged
// from the database entirely (cascading to their assignees, chat, attachments,
// status history, etc.). "Done" time is taken from the most recent transition
// into DONE (StatusHistory), falling back to the request's updatedAt.
const DONE_RETENTION_DAYS = 3;

// DISABLED BY DEFAULT DURING THE INTEGRATION.
//
// This function hard-deletes rows, and it is invoked from GET /api/marketing/dashboard
// — i.e. merely *loading the dashboard* destroys any request that has been DONE for
// more than three days, along with its chat and attachments. While we are pointing a
// development build at EmPortal's live database, that is unacceptable: opening a page
// would silently delete production data.
//
// It also never removes the corresponding R2 objects, so purged attachments leak
// their storage forever.
//
// Set MARKETING_ENABLE_DONE_PURGE=true to re-enable. Before doing so it should be
// moved off the GET path onto the host app's existing pg_cron -> /api/push/cron
// schedule, given a retention measured in months rather than days, and taught to
// delete the R2 objects first.
const PURGE_ENABLED = process.env.MARKETING_ENABLE_DONE_PURGE === 'true';

// Best-effort: deletes expired DONE requests and returns how many were removed.
// Safe to call frequently — it's a single query that does nothing when nothing
// has expired. Returns 0 without touching the database while disabled.
export async function purgeExpiredDoneRequests(): Promise<number> {
  if (!PURGE_ENABLED) return 0;
  try {
    const rows = await sql`
      DELETE FROM "Request" r
      WHERE r.status = 'DONE'
        AND COALESCE(
          (SELECT max(sh."changedAt") FROM "StatusHistory" sh
             WHERE sh."requestId" = r.id AND sh."toStatus" = 'DONE'),
          r."updatedAt"
        ) < now() - make_interval(days => ${DONE_RETENTION_DAYS})
      RETURNING r.id`;
    return (rows as any[]).length;
  } catch (e) {
    console.error('[cleanup] purgeExpiredDoneRequests failed:', e);
    return 0;
  }
}
