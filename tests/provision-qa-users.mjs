// Provision QA test accounts. Idempotent. Companion teardown: teardown-qa-users.mjs
//
// Mints one account per role tier so the permission policies can be exercised
// against a real session rather than asserted about in the abstract.
//
// Every credential comes from tests/.qa-env.json, which is gitignored. Nothing
// here may be hard-coded: these are real accounts on a real project.
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(new URL('./.qa-env.json', import.meta.url), 'utf8'));
const env = { SUPABASE_URL: cfg.SUPABASE_URL, SERVICE_ROLE: cfg.SERVICE_ROLE, ANON: cfg.ANON };
const QA = { password: cfg.password, users: cfg.users };
const { SUPABASE_URL, SERVICE_ROLE, ANON } = env;

const STAMP = '20260719';
const PASSWORD = QA.password;
if (!PASSWORD) throw new Error('tests/.qa-env.json is missing "password"');

// After 20260811000001 the boundary persona is `volunteer`, not `associate`:
// an associate now passes is_org_member() and sees everything, so an account
// with that role can no longer prove that a permission boundary holds. The two
// QA_ASSOC accounts are therefore volunteers, and a separate QA_ASSOCIATE
// account exists to exercise the new "edits everything, deletes nothing" tier.
//
// `team_lead` is gone from the check constraint; QA_LEAD is an editor.
const USERS = [
  { pid: `QA_ASSOC_${STAMP}`,  name: `QA_Associate ${STAMP}`,  email: `qa.assoc.${STAMP}@utmsu.ca`, role: 'volunteer' },
  { pid: `QA_LEAD_${STAMP}`,   name: `QA_Lead ${STAMP}`,       email: `qa.lead.${STAMP}@utmsu.ca`,  role: 'editor' },
  // Deliberate duplicate display name of the associate: reproduces the live
  // MBR-015/MBR-016 "Caroline Gombalova" collision in a controlled pair.
  { pid: `QA_TWIN_${STAMP}`,   name: `QA_Associate ${STAMP}`,  email: `qa.twin.${STAMP}@utmsu.ca`,  role: 'volunteer' },
  { pid: `QA_ASSOCIATE_${STAMP}`, name: `QA_NoDelete ${STAMP}`, email: `qa.associate.${STAMP}@utmsu.ca`, role: 'associate' },
];

const admin = (path, opts = {}) =>
  fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_ROLE,
      Authorization: `Bearer ${SERVICE_ROLE}`,
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });

const sql = async (query) => {
  // people rows go through the REST endpoint using service_role (bypasses RLS)
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${query.fn}`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_ROLE,
      Authorization: `Bearer ${SERVICE_ROLE}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(query.args),
  });
  return res;
};

const out = [];

for (const u of USERS) {
  // 1. auth user (email pre-confirmed so password login works immediately)
  let authId = null;
  const list = await admin(`admin/users?filter=${encodeURIComponent(u.email)}`);
  const listed = await list.json();
  const existing = (listed.users || []).find(x => x.email === u.email);

  if (existing) {
    authId = existing.id;
    out.push(`auth user exists   : ${u.email} (${authId})`);
  } else {
    const res = await admin('admin/users', {
      method: 'POST',
      body: JSON.stringify({ email: u.email, password: PASSWORD, email_confirm: true }),
    });
    const body = await res.json();
    if (!res.ok) { out.push(`AUTH CREATE FAILED : ${u.email} -> ${JSON.stringify(body)}`); continue; }
    authId = body.id;
    out.push(`auth user created  : ${u.email} (${authId})`);
  }

  // 2. people row (service_role bypasses RLS)
  const res = await fetch(`${SUPABASE_URL}/rest/v1/people?on_conflict=id`, {
    method: 'POST',
    headers: {
      apikey: SERVICE_ROLE,
      Authorization: `Bearer ${SERVICE_ROLE}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify([{
      id: u.pid, name: u.name, email: u.email,
      role: u.role, status: 'active', auth_user_id: authId,
    }]),
  });
  const pbody = await res.text();
  out.push(`  people row       : ${res.status} ${res.ok ? u.pid + ' role=' + u.role : pbody.slice(0, 200)}`);
}

console.log(out.join('\n'));
console.log('\nAll QA accounts share the password in tests/.qa-env.json.');
