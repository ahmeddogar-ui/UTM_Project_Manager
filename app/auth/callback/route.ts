import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { findPersonByEmail, personHasAccess } from '@/lib/auth/person';

export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get('code');

  // Google can hand back an error instead of a code — a denied consent, a
  // blocked embedded webview. Passing it through means the login page can say
  // something true rather than "missing_code".
  const oauthError = searchParams.get('error');
  if (oauthError) {
    return NextResponse.redirect(`${origin}/login?error=${encodeURIComponent(oauthError)}`);
  }
  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = createClient();

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    return NextResponse.redirect(`${origin}/login?error=auth_failed`);
  }

  // Matched case-insensitively via the shared helper: Google lowercases the
  // address, the column is normalised (20260801000004), and this used to be a
  // case-sensitive `.eq` that locked out anyone stored with a capital letter.
  const person = await findPersonByEmail(supabase, data.user.email);

  if (!personHasAccess(person)) {
    // Sign out so they are not left half-authenticated: holding a Supabase
    // session with no seat is the state that makes "I clicked sign in and
    // nothing happened" impossible to diagnose.
    await supabase.auth.signOut();
    return NextResponse.redirect(`${origin}/access-denied`);
  }

  // First login for someone already on the roster: bind the Google account to
  // their row. `pending` becomes `active` here — that is what pending means.
  if (person && !person.auth_user_id) {
    const { error: linkError } = await supabase
      .from('people')
      .update({ auth_user_id: data.user.id, status: 'active' })
      .eq('id', person.id);

    if (linkError) {
      // Their row exists but could not be linked, so every RLS policy will
      // resolve them to nobody. Failing here beats dropping them into an app
      // where nothing is visible and nothing explains why.
      console.error('[auth/callback] failed to link auth user to person:', linkError.message);
      await supabase.auth.signOut();
      return NextResponse.redirect(`${origin}/login?error=link_failed`);
    }
  }

  return NextResponse.redirect(`${origin}/big-events`);
}
