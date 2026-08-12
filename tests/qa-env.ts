import fs from 'node:fs';
import path from 'node:path';

/**
 * Single source of QA credentials for the whole suite.
 *
 * These used to be read from a session-scoped scratchpad directory, which meant
 * the suite worked only in the session that created it: anywhere else, auth
 * setup failed and all 29 tests errored out, which reads as "the app is broken"
 * rather than "a file is missing".
 *
 * tests/.qa-env.json is gitignored. To recreate it, see §1 of QA_REPORT.md.
 */

export interface QaUser {
  pid: string;
  name: string;
  email: string;
  role: 'volunteer' | 'associate' | 'editor' | 'admin';
}

interface QaEnv {
  SUPABASE_URL: string;
  ANON: string;
  SERVICE_ROLE: string;
  password: string;
  users: QaUser[];
}

const FILE = path.join(__dirname, '.qa-env.json');

if (!fs.existsSync(FILE)) {
  throw new Error(
    `Missing ${FILE}.\n` +
      `The QA suite needs credentials for its test accounts. See QA_REPORT.md §1 ` +
      `for how to regenerate them. This is a setup problem, not a test failure.`
  );
}

export const qa: QaEnv = JSON.parse(fs.readFileSync(FILE, 'utf8'));

/**
 * Privileged REST call. Used only to arrange fixtures, never to assert.
 *
 * Originally a service-role call. This checkout has no service-role key (the
 * project deliberately ships without one), so when SERVICE_ROLE is empty this
 * falls back to the QA team lead's own JWT. The practical difference is that
 * RLS still applies — but is_team_lead() short-circuits nearly every policy in
 * this schema, so fixture arrangement behaves the same. Where it does NOT
 * behave the same is any assertion of absence on an RLS-filtered table: prefer
 * tests/qa-rest.ts, which is explicit about identity.
 */
let leadToken: Promise<string> | null = null;
const getLeadToken = () => {
  if (!leadToken) {
    leadToken = (async () => {
      const lead = qa.users.find(u => u.role === 'editor');
      if (!lead) throw new Error('no editor in tests/.qa-env.json');
      const r = await fetch(`${qa.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: qa.ANON, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: lead.email, password: qa.password }),
      });
      const j = await r.json();
      if (!r.ok || !j.access_token) throw new Error(`QA lead sign-in failed: ${JSON.stringify(j)}`);
      return j.access_token as string;
    })();
  }
  return leadToken;
};

export const svc = async (p: string, init: RequestInit = {}) => {
  const key = qa.SERVICE_ROLE || (await getLeadToken());
  return fetch(`${qa.SUPABASE_URL}/rest/v1/${p}`, {
    ...init,
    headers: {
      apikey: qa.SERVICE_ROLE || qa.ANON,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...((init.headers as Record<string, string>) || {}),
    },
  });
};

export const userBy = (match: (u: QaUser) => boolean): QaUser => {
  const u = qa.users.find(match);
  if (!u) throw new Error('no QA user matched');
  return u;
};
