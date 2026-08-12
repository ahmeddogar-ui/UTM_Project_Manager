import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { requireEnv } from './env';

// Neon serverless HTTP driver — a tiny, stateless SQL-over-HTTP client with NO
// query engine (Prisma shipped a ~2.2MB WASM engine that loaded on every request
// and pushed the Cloudflare worker past its resource limits). Use `sql\`...\`` for
// static queries and `sql.query(text, params)` for dynamic/parameterized ones.
//
// The client is built lazily and memoized: DATABASE_URL is read on the first
// query rather than at module eval, so importing this file during `next build`
// (which evaluates route modules to discover their config) cannot fail.
let memo: NeonQueryFunction<false, false> | null = null;
function client(): NeonQueryFunction<false, false> {
  if (!memo) memo = neon(requireEnv('DATABASE_URL'));
  return memo;
}

// Proxy preserves both call shapes used across the codebase:
//   sql`SELECT ...`            → apply trap
//   sql.query(text, params)    → get trap
export const sql = new Proxy(function () {} as unknown as NeonQueryFunction<false, false>, {
  apply: (_target, _thisArg, args: unknown[]) =>
    (client() as unknown as (...a: unknown[]) => unknown)(...args),
  get: (_target, prop: string | symbol) => (client() as unknown as Record<string | symbol, unknown>)[prop],
}) as NeonQueryFunction<false, false>;

// Prisma generated string ids (@default(cuid())) and updatedAt (@updatedAt) on the
// client, so the DB columns have no defaults — raw inserts must supply both.
export function newId(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

// Reusable SELECT producing a Request with the exact nested shape the UI expects
// from the old Prisma `include`: category, creator, assignees[].user, and _count.
// Append WHERE / ORDER BY / LIMIT and run via sql.query(REQUEST_WITH_RELATIONS + ..., params).
export const REQUEST_WITH_RELATIONS = `
  SELECT
    r.*,
    (SELECT json_build_object('id', c.id, 'name', c.name, 'color', c.color)
       FROM "Category" c WHERE c.id = r."categoryId") AS category,
    (SELECT json_build_object('id', u.id, 'name', u.name, 'email', u.email, 'image', u.image)
       FROM "User" u WHERE u.id = r."creatorId") AS creator,
    COALESCE((
      SELECT json_agg(json_build_object(
        'id', ra.id, 'requestId', ra."requestId", 'userId', ra."userId",
        'user', json_build_object('id', au.id, 'name', au.name, 'email', au.email, 'image', au.image)
      ))
      FROM "RequestAssignee" ra JOIN "User" au ON au.id = ra."userId"
      WHERE ra."requestId" = r.id
    ), '[]'::json) AS assignees,
    json_build_object(
      'chatMessages', (SELECT count(*)::int FROM "ChatMessage" cm WHERE cm."requestId" = r.id),
      'attachments',  (SELECT count(*)::int FROM "Attachment" a  WHERE a."requestId" = r.id)
    ) AS "_count"
  FROM "Request" r
`;

export async function getRequestWithRelations(id: string): Promise<any | null> {
  const rows = await sql.query(`${REQUEST_WITH_RELATIONS} WHERE r.id = $1`, [id]);
  return rows[0] ?? null;
}

// Lightweight load of just the fields every per-request permission check needs:
// creator, assignees, status, and the category's auto-assign role (for the
// Social-Media-Manager visibility rule). Used by the chat/attachment/file routes
// to feed canAccessChat / canViewRequest. Returns null when the request is gone.
export async function getRequestAccessInfo(id: string): Promise<
  | {
      creatorId: string;
      assigneeIds: string[];
      status: string;
      autoAssignRole: string | null;
      title: string;
      requestNumber: string;
    }
  | null
> {
  const rows = await sql`
    SELECT r."creatorId", r.title, r.status, r."requestNumber",
      (SELECT c."autoAssignRole" FROM "Category" c WHERE c.id = r."categoryId") AS "autoAssignRole",
      COALESCE((SELECT json_agg(ra."userId") FROM "RequestAssignee" ra WHERE ra."requestId" = r.id), '[]'::json) AS "assigneeIds"
    FROM "Request" r WHERE r.id = ${id}`;
  const row = rows[0] as any;
  if (!row) return null;
  return {
    creatorId: row.creatorId,
    assigneeIds: (row.assigneeIds as string[]) || [],
    status: row.status,
    autoAssignRole: row.autoAssignRole ?? null,
    title: row.title,
    requestNumber: row.requestNumber,
  };
}
