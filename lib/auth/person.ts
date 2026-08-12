import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Resolving a signed-in Google account to a `people` row.
 *
 * This lived in two places — app/auth/callback/route.ts and middleware.ts —
 * with two different spellings (`.single()` vs `.maybeSingle()`) and the same
 * bug in both: `.eq('email', user.email)` is case-sensitive in Postgres, while
 * Google always returns the address lowercased. A row stored as
 * "Caroline@utmsu.ca" therefore matched nothing and its owner was sent to
 * /access-denied with no explanation.
 *
 * The lookup is one function now precisely because it has to be fixed in both
 * callers at once, and a duplicated fix is a fix waiting to come half-undone.
 */

export interface PersonRow {
  id: string;
  status: 'pending' | 'active' | 'revoked';
  auth_user_id: string | null;
}

/**
 * The address as it is stored: lowercase, trimmed.
 *
 * 20260801000004 normalises the column and holds it there with a trigger plus a
 * check, so an exact match on the normalised form is correct AND index-friendly.
 * Deliberately not `.ilike()` — that treats `%` and `_` in the input as
 * wildcards, which is a strange thing to hand a user-controlled string.
 */
export const normaliseEmail = (email: string): string => email.trim().toLowerCase();

/** The caller's people row, or null if this Google account has no seat. */
export async function findPersonByEmail(
  supabase: SupabaseClient,
  email: string | null | undefined
): Promise<PersonRow | null> {
  if (!email) return null;

  const { data } = await supabase
    .from('people')
    .select('id, status, auth_user_id')
    .eq('email', normaliseEmail(email))
    .maybeSingle();

  return (data as PersonRow | null) ?? null;
}

/**
 * Whether a row grants entry. `pending` counts: it means someone who has been
 * added to the roster but has not linked their Google account yet, and they are
 * expected to work the moment they sign in. Only `revoked` is a refusal.
 *
 * This must agree with current_person_id() / is_team_lead() in the database
 * (20260801000003), which exclude exactly the same status and no other.
 */
export const personHasAccess = (person: PersonRow | null): boolean =>
  person !== null && person.status !== 'revoked';
