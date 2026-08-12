// One-off, idempotent migration for Web Push. Creates the PushSubscription
// table. Safe to re-run. Run with: node scripts/migrate-push.mjs
import { neon } from '@neondatabase/serverless';


const DATABASE_URL = process.env.DATABASE_URL?.replace(/"/g, '');
if (!DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const sql = neon(DATABASE_URL);

const statements = [
  `CREATE TABLE IF NOT EXISTS "PushSubscription" (
     "id"        text PRIMARY KEY,
     "userId"    text NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
     "endpoint"  text NOT NULL UNIQUE,
     "p256dh"    text NOT NULL,
     "auth"      text NOT NULL,
     "createdAt" timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS "PushSubscription_userId_idx" ON "PushSubscription" ("userId")`,
];

for (const stmt of statements) {
  await sql.query(stmt);
  console.log('OK:', stmt.split('\n')[0]);
}
console.log('Migration complete.');
