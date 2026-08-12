// One-off, idempotent migration for the "custom fields per request type" feature.
// Adds Category.fields (the per-type field definitions) and Request.customFields
// (the per-request answers). Safe to re-run. Run with: node scripts/migrate-custom-fields.mjs
import { neon } from '@neondatabase/serverless';


const DATABASE_URL = process.env.DATABASE_URL?.replace(/"/g, '');
if (!DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const sql = neon(DATABASE_URL);

const statements = [
  `ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "fields" jsonb`,
  `ALTER TABLE "Request"  ADD COLUMN IF NOT EXISTS "customFields" jsonb`,
];

for (const stmt of statements) {
  await sql.query(stmt);
  console.log('OK:', stmt);
}
console.log('Migration complete.');
