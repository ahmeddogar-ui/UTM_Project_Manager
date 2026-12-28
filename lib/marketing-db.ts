import { neon } from '@neondatabase/serverless';

/**
 * A read-only window onto the marketing database.
 *
 * The marketing application is a separate codebase with its own deployment and
 * its own Postgres. This module exists so that nothing on the project-manager
 * side has to import from `marketing/` to show a request title — the only
 * coupling is to a handful of column names, stated here in one place, rather
 * than to another team's helper modules that may be refactored underneath us.
 *
 * READ ONLY, and that is a rule rather than an observation. Every write to a
 * request — creating one, changing its status, assigning it — belongs to the
 * marketing application. This file must never gain an INSERT, UPDATE or DELETE.
 *
 * Column names in that schema are camelCase and therefore case-sensitive in
 * Postgres, so they are double-quoted throughout.
 */

export interface MarketingRequestSummary {
  id: string;
  requestNumber: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
  createdAt: string;
  creatorName: string | null;
  categoryName: string | null;
  categoryColor: string | null;
}

function client() {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  return neon(url);
}

/** Summaries for a set of request ids, in the marketing app's own order. */
export async function getRequestSummaries(ids: string[]): Promise<MarketingRequestSummary[]> {
  if (ids.length === 0) return [];
  const sql = client();
  if (!sql) return [];

  const rows = await sql.query(
    `SELECT r.id,
            r."requestNumber",
            r.title,
            r.status::text     AS status,
            r.priority::text   AS priority,
            r."dueDate",
            r."createdAt",
            u.name             AS "creatorName",
            c.name             AS "categoryName",
            c.color            AS "categoryColor"
       FROM "Request" r
       LEFT JOIN "User" u     ON u.id = r."creatorId"
       LEFT JOIN "Category" c ON c.id = r."categoryId"
      WHERE r.id = ANY($1::text[])
      ORDER BY r."createdAt" DESC`,
    [ids]
  );
  return rows as unknown as MarketingRequestSummary[];
}

/**
 * Requests this person created since a moment in time.
 *
 * This is what makes linking automatic without the marketing form knowing
 * anything about events. Somebody presses "New request" on an event, we note
 * the time, and the next time the page is opened we ask which requests they
 * have raised since — normally exactly one, the one they just filled in.
 *
 * Ordered oldest-first so that if two were raised in the window, the one
 * belonging to the recorded intent is matched first.
 */
export async function getRequestsCreatedSince(
  personId: string,
  personEmail: string | null,
  since: string,
  limit = 5
): Promise<MarketingRequestSummary[]> {
  const sql = client();
  if (!sql) return [];

  // Matched on the person's id AND on every marketing User row carrying their
  // email -- not on the id alone.
  //
  // The two systems are supposed to share one id: marketing User.id equals
  // people.id, established by a one-time remap. That remap has NOT fully run.
  // The live table holds a mixture -- 'MBR-001' beside 'da051375f2ee4a5b...'
  // and 'test-normal' -- so matching only on people.id silently finds nothing
  // for anybody still on a legacy id, with no error to notice. Email is the
  // key the identity bridge actually resolves people by, and it is unique on
  // that table, so it holds whether or not the remap ever completes.
  const rows = await sql.query(
    `SELECT r.id,
            r."requestNumber",
            r.title,
            r.status::text     AS status,
            r.priority::text   AS priority,
            r."dueDate",
            r."createdAt",
            u.name             AS "creatorName",
            c.name             AS "categoryName",
            c.color            AS "categoryColor"
       FROM "Request" r
       LEFT JOIN "User" u     ON u.id = r."creatorId"
       LEFT JOIN "Category" c ON c.id = r."categoryId"
      WHERE (
              r."creatorId" = $1
              OR ($2 <> '' AND lower(u.email) = lower($2))
            )
        AND r."createdAt" >= $3
      ORDER BY r."createdAt" ASC
      LIMIT $4`,
    [personId, personEmail ?? '', since, limit]
  );
  return rows as unknown as MarketingRequestSummary[];
}

/**
 * Requests available to attach by hand, for the picker.
 *
 * Deliberately NOT scoped to the caller. The first version returned only what
 * you created or were assigned to, which mirrored the marketing tool's own
 * visibility rules -- and made the feature useless for its main case: a
 * designer raises the request, and the person running the event wants it shown
 * on the event.
 *
 * The trade-off, stated: anyone who can see an event can now search request
 * titles and numbers across the whole marketing tool. Only the summary is
 * exposed here -- never the description, the chat, or the attachments -- and
 * opening a request still lands in the marketing application, which applies
 * its own rules about who may read it.
 */
export async function searchRequests(query: string, limit = 20) {
  const sql = client();
  if (!sql) return [];

  const like = `%${query}%`;
  const rows = await sql.query(
    `SELECT r.id,
            r."requestNumber",
            r.title,
            r.status::text   AS status,
            r.priority::text AS priority,
            r."dueDate",
            r."createdAt",
            u.name           AS "creatorName",
            c.name           AS "categoryName",
            c.color          AS "categoryColor"
       FROM "Request" r
       LEFT JOIN "User" u     ON u.id = r."creatorId"
       LEFT JOIN "Category" c ON c.id = r."categoryId"
      WHERE ($1 = '' OR r.title ILIKE $2 OR r."requestNumber" ILIKE $2)
      ORDER BY r."createdAt" DESC
      LIMIT $3`,
    [query, like, limit]
  );
  return rows as unknown as MarketingRequestSummary[];
}
