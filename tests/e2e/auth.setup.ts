import { test as setup, expect } from '@playwright/test';
import { createServerClient } from '@supabase/ssr';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The login page offers Google OAuth only, which cannot be scripted. Instead we
 * sign in with a password against Supabase directly and hand Playwright the
 * exact cookies the app's middleware expects.
 *
 * We use the app's own @supabase/ssr client to do it rather than hand-rolling
 * the cookie encoding: `sb-<ref>-auth-token` is base64-prefixed and chunked
 * above ~3.2KB, and reimplementing that is how you get a suite that breaks on a
 * library bump for reasons unrelated to the app.
 */

import { qa, userBy } from '../qa-env';

const URL_ = qa.SUPABASE_URL;
const ANON = qa.ANON;

async function mint(email: string, password: string, file: string) {
  const jar: { name: string; value: string }[] = [];

  const supabase = createServerClient(URL_, ANON, {
    cookies: {
      getAll: () => jar,
      setAll: (toSet) => toSet.forEach(({ name, value }) => jar.push({ name, value })),
    },
  });

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  expect(error, `sign-in failed for ${email}: ${error?.message}`).toBeNull();
  expect(data.session, `no session for ${email}`).toBeTruthy();

  const storage = {
    cookies: jar.map((c) => ({
      name: c.name,
      value: c.value,
      domain: 'localhost',
      path: '/',
      expires: -1,
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as const,
    })),
    origins: [],
  };

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(storage, null, 2));
}

setup('mint associate session', async () => {
  const u = userBy(x => x.role === 'volunteer' && x.pid.includes('ASSOC'));
  await mint(u.email, qa.password, 'tests/.auth/associate.json');
});

setup('mint team_lead session', async () => {
  const u = userBy(x => x.role === 'editor');
  await mint(u.email, qa.password, 'tests/.auth/lead.json');
});
