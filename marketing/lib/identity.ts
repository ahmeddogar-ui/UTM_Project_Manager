import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { sql } from './db';
import type { Role } from '@marketing/types';

// The single bridge between the host app's identity (Supabase auth -> people)
// and the marketing module's identity (Neon "User").
//
// EmPortal used to own its own users via NextAuth + Google OAuth. It no longer
// does. `people.id` (text, e.g. "MBR-010") is now authoritative and is written
// straight into "User".id, so every one of the 12 FK columns that reference it
// carries a people id. There is deliberately no second identity and no mapping
// table: "User" is a mirror, not a source of truth.
//
// Two role systems, one rule connecting them:
//   people.role  ('admin' | 'team_lead' | 'associate')  org-wide access tier
//   User.role    (Role enum below)                      marketing job function
// The only cross-system rule is: people.role === 'admin' implies marketing ADMIN
// ("Webmaster"). It is an implication, not an equivalence — a Webmaster granted
// ADMIN inside the marketing admin UI is never demoted by this sync.

export interface MarketingUser {
  id: string; // people.id, e.g. "MBR-010"
  role: Role; // marketing job function, from Neon
  name: string | null;
  email: string | null;
  image: string | null;
  isActive: boolean;
}

// Baseline for anyone who has a PM-tool account but has never been given a
// marketing job role. See the comment on `Role` in @marketing/types.
const DEFAULT_ROLE: Role = 'MEMBER';

interface PersonRow {
  id: string;
  name: string | null;
  email: string | null;
  role: string | null;
  status: string;
}

interface UserRow {
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: Role;
  isActive: boolean;
}

async function resolve(): Promise<MarketingUser | null> {
  const supabase = createClient();

  // getUser() validates the JWT server-side. Never swap for getSession().
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Primary lookup mirrors current_person_id(): auth.users.id -> people.auth_user_id.
  // The email fallback covers a people row an admin created but which has not yet
  // self-linked in /auth/callback, and matches what middleware.ts keys on.
  const columns = 'id, name, email, role, status';
  let person = (
    await supabase.from('people').select(columns).eq('auth_user_id', user.id).maybeSingle()
  ).data as PersonRow | null;

  if (!person && user.email) {
    person = (
      await supabase.from('people').select(columns).eq('email', user.email).maybeSingle()
    ).data as PersonRow | null;
  }

  if (!person) return null;

  // 'pending' is allowed through: it means added by an admin but not yet linked.
  // Only 'revoked' denies. This is where EmPortal's isActive flag — which the
  // original code set on the session and then never checked anywhere — finally
  // becomes load-bearing.
  if (person.status === 'revoked') return null;

  const image = (user.user_metadata?.avatar_url as string | undefined) ?? null;
  const isActive = person.status === 'active';
  const orgAdmin = person.role === 'admin';

  const rows = (await sql`
    SELECT id, name, email, image, role, "isActive"
    FROM "User"
    WHERE id = ${person.id}
  `) as unknown as UserRow[];

  const existing = rows[0];

  if (!existing) {
    // First visit to /marketing: provision the mirror row so the person shows up
    // in the marketing admin UI and can be promoted out of MEMBER.
    const role: Role = orgAdmin ? 'ADMIN' : DEFAULT_ROLE;
    try {
      await sql`
        INSERT INTO "User" (id, name, email, image, role, "isActive", "lastLogin", "updatedAt")
        VALUES (${person.id}, ${person.name}, ${person.email}, ${image},
                ${role}::"Role", ${isActive}, now(), now())
        ON CONFLICT (id) DO NOTHING
      `;
    } catch (err) {
      // "User".email is UNIQUE. A collision here means a legacy row still holds
      // this email under its old cuid id — i.e. the one-time id remap
      // (marketing/scripts/remap-user-ids-to-people.mjs) has not been run.
      throw new Error(
        `[marketing] Could not provision User row for ${person.id}. ` +
          `If this is a unique-violation on email, the User.id -> people.id remap ` +
          `has not been run against this database. Original: ${(err as Error).message}`
      );
    }
    return { id: person.id, role, name: person.name, email: person.email, image, isActive };
  }

  // Never demote: the rule is admin => ADMIN, not admin <=> ADMIN.
  const role: Role = orgAdmin ? 'ADMIN' : existing.role;

  // Only write when something actually drifted, so the common path is read-only.
  const drifted =
    existing.name !== person.name ||
    existing.email !== person.email ||
    existing.image !== image ||
    existing.isActive !== isActive ||
    existing.role !== role;

  if (drifted) {
    await sql`
      UPDATE "User"
      SET name = ${person.name}, email = ${person.email}, image = ${image},
          role = ${role}::"Role", "isActive" = ${isActive}, "updatedAt" = now()
      WHERE id = ${person.id}
    `;
  }

  return { id: person.id, role, name: person.name, email: person.email, image, isActive };
}

/**
 * Resolve the current person as a marketing user, or null if they are not
 * signed in, have no `people` row, or have been revoked.
 *
 * Wrapped in React `cache()` so the layout and every route handler in a single
 * request share one Supabase round-trip and one Neon read.
 *
 * Returns null rather than throwing so API routes keep their existing shape:
 *     const user = await getMarketingUser();
 *     if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
 */
export const getMarketingUser = cache(resolve);
