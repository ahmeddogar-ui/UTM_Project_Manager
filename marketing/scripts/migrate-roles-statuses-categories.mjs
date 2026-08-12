// One-off, idempotent migration for the auto-assignment workflow:
//   • adds the CONTENT_CREATOR / SOCIAL_MEDIA_MANAGER roles and the BLOCKED status
//   • adds Category."autoAssignRole" and Category."dueDateLabel"
//   • seeds the request types (Posts, Reels, Story, Misc., Website, Photography,
//     Volunteer) with their preset custom fields + auto-assign role + date-field label.
// Safe to re-run. Run with: node scripts/migrate-roles-statuses-categories.mjs
import { neon } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';


const DATABASE_URL = process.env.DATABASE_URL?.replace(/"/g, '');
if (!DATABASE_URL) {
  console.error('DATABASE_URL is not set.');
  process.exit(1);
}
const sql = neon(DATABASE_URL);
const newId = () => randomUUID().replace(/-/g, '');

// ── 1. Enum + column changes (each runs as its own autocommit statement) ──────
const ddl = [
  `ALTER TYPE "Role"   ADD VALUE IF NOT EXISTS 'CONTENT_CREATOR'`,
  `ALTER TYPE "Role"   ADD VALUE IF NOT EXISTS 'SOCIAL_MEDIA_MANAGER'`,
  `ALTER TYPE "Role"   ADD VALUE IF NOT EXISTS 'VOLUNTEER_COORDINATOR'`,
  `ALTER TYPE "Status" ADD VALUE IF NOT EXISTS 'BLOCKED'`,
  `ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "autoAssignRole" "Role"`,
  `ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "dueDateLabel" text`,
];

for (const stmt of ddl) {
  await sql.query(stmt);
  console.log('OK:', stmt);
}

// ── 2. Seed the request-type categories ──────────────────────────────────────
const t = (key, label) => ({ key, label, type: 'text' });
const ta = (key, label) => ({ key, label, type: 'textarea' });
const num = (key, label) => ({ key, label, type: 'number' });

const categories = [
  {
    name: 'Posts',
    color: '#6366f1',
    description: 'Request graphics and schedule a post for our social media pages at least TWO WEEKS in advance of promotions.',
    autoAssignRole: 'DESIGNER',
    dueDateLabel: 'Posting date',
    fields: [
      ta('eventDetails', 'Event details (time, date, location)'),
      t('registrationLink', 'Registration link'),
      t('collaboration', 'Collaboration with (name + IG handle)'),
      ta('additionalDetails', 'Additional details (incentives to participate, etc.)'),
    ],
  },
  {
    name: 'Reels',
    color: '#ec4899',
    description: 'Request reels and schedule a post for our social media pages at least TWO WEEKS in advance of promotions.',
    autoAssignRole: 'CONTENT_CREATOR',
    dueDateLabel: 'Posting date',
    fields: [
      ta('eventDetails', 'Event details (time, date, location)'),
      t('registrationLink', 'Registration link'),
      t('collaboration', 'Collaboration with (name + IG handle)'),
      t('reelIdea', 'Reel idea (link/concept)'),
      ta('additionalDetails', 'Additional details (incentives to participate, etc.)'),
    ],
  },
  {
    // Mirrors Posts — auto-assigning to DESIGNER also gives the Social Media
    // Manager visibility once the request reaches Awaiting Approval.
    name: 'Story',
    color: '#f97316',
    description: 'Request Instagram story graphics and schedule them for our social media pages at least TWO WEEKS in advance of promotions.',
    autoAssignRole: 'DESIGNER',
    dueDateLabel: 'Posting date',
    fields: [
      ta('eventDetails', 'Event details (time, date, location)'),
      t('registrationLink', 'Registration link'),
      t('collaboration', 'Collaboration with (name + IG handle)'),
      ta('additionalDetails', 'Additional details (incentives to participate, etc.)'),
    ],
  },
  {
    name: 'Misc.',
    color: '#f59e0b',
    description: 'Request document designs, customized merch, signage, etc. at least THREE WEEKS in advance of need.',
    autoAssignRole: 'DESIGNER',
    dueDateLabel: 'Date required',
    fields: [
      t('materialType', 'Type of material (print, merch, signage, etc.)'),
      t('relevantLinks', 'Relevant links'),
      ta('description', 'Description'),
    ],
  },
  {
    name: 'Website',
    color: '#10b981',
    description: 'Request changes to the website at least THREE DAYS in advance of need.',
    autoAssignRole: 'ADMIN',
    dueDateLabel: 'Date required',
    fields: [
      ta('editDescription', 'Description of edit/addition/removal'),
      t('relevantLinks', 'Relevant links'),
    ],
  },
  {
    name: 'Photography',
    color: '#3b82f6',
    description: 'Request photographers at least THREE DAYS in advance of need.',
    autoAssignRole: 'MANAGER',
    dueDateLabel: 'Date required',
    fields: [
      ta('eventDetails', 'Event details (time, date, location)'),
      t('relevantLinks', 'Relevant links'),
    ],
  },
  {
    name: 'Volunteer',
    color: '#8b5cf6',
    description: 'Request volunteers for an event or initiative.',
    autoAssignRole: 'VOLUNTEER_COORDINATOR',
    dueDateLabel: 'Date volunteers are needed',
    fields: [
      num('volunteerCount', 'Amount of volunteers'),
      ta('eventDetails', 'Event details (time, date, location)'),
      ta('additionalDetails', 'Additional details (for volunteers)'),
    ],
  },
];

for (const c of categories) {
  await sql.query(
    `INSERT INTO "Category" (id, name, color, description, fields, "autoAssignRole", "dueDateLabel", "isActive", "updatedAt")
     VALUES ($1, $2, $3, $4, $5::jsonb, $6::"Role", $7, true, now())
     ON CONFLICT (name) DO UPDATE SET
       color = EXCLUDED.color,
       description = EXCLUDED.description,
       fields = EXCLUDED.fields,
       "autoAssignRole" = EXCLUDED."autoAssignRole",
       "dueDateLabel" = EXCLUDED."dueDateLabel",
       "isActive" = true,
       "updatedAt" = now()`,
    [newId(), c.name, c.color, c.description, JSON.stringify(c.fields), c.autoAssignRole, c.dueDateLabel]
  );
  console.log('Seeded category:', c.name);
}

console.log('Migration complete.');
