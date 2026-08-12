import { sql } from './db';

export async function getNextRequestNumber(): Promise<string> {
  const rows = await sql`
    INSERT INTO "RequestCounter" (id, count) VALUES ('singleton', 1)
    ON CONFLICT (id) DO UPDATE SET count = "RequestCounter".count + 1
    RETURNING count`;
  return `REQ-${String(rows[0].count).padStart(4, '0')}`;
}
