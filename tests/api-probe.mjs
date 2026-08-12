// PHASE 5: PostgREST API probes as a genuine ASSOCIATE (not service_role).
// Everything targets QA_-prefixed rows only.
import fs from 'node:fs';
const cfg = JSON.parse(fs.readFileSync(new URL('./.qa-env.json', import.meta.url), 'utf8'));
const env = { SUPABASE_URL: cfg.SUPABASE_URL, SERVICE_ROLE: cfg.SERVICE_ROLE, ANON: cfg.ANON };
const QA = { password: cfg.password, users: cfg.users };
const { SUPABASE_URL, SERVICE_ROLE, ANON } = env;

const assoc = QA.users.find(u => u.pid.includes('ASSOC'));

// sign in as the associate to get a real user JWT
const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: ANON, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: assoc.email, password: QA.password }),
});
const { access_token } = await r.json();
if (!access_token) { console.log('sign-in failed'); process.exit(1); }

const H = { apikey: ANON, Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' };
const rest = (p, o = {}) => fetch(`${SUPABASE_URL}/rest/v1/${p}`, { ...o, headers: { ...H, ...(o.headers || {}) } });

const log = (label, res, extra = '') =>
  console.log(`${label.padEnd(58)} ${String(res.status).padEnd(4)} ${extra}`);

console.log('\n=== A. Can an associate write an arbitrary status? ===');
for (const bad of ['💥 arbitrary', '', 'A'.repeat(5000), 'Done; DROP TABLE tasks']) {
  const res = await rest('tasks?id=eq.QA_T01_20260719', {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status: bad }),
  });
  const body = await res.text();
  log(`PATCH status=${JSON.stringify(bad.slice(0, 22))}`, res, res.ok ? 'ACCEPTED' : body.slice(0, 80));
}

console.log('\n=== B. Writing to a task the associate does NOT own ===');
{
  const res = await rest('tasks?id=eq.T-022', {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ status: 'Blocked' }),
  });
  const body = await res.text();
  log('PATCH someone else\'s task T-022', res, body === '[]' ? 'RLS denied (0 rows) - correct' : body.slice(0, 90));
}

console.log('\n=== C. Reading tables that should be protected ===');
for (const t of ['people?select=id,email,role', 'push_subscriptions?select=id', 'drive_tokens?select=person_id',
                 'calendar_feeds?select=token', 'notification_kill_switch?select=*',
                 'tasks_due_date_backup?select=*', 'event_individual_access_backup_000014?select=*']) {
  const res = await rest(t);
  const body = await res.json().catch(() => []);
  log(`GET ${t.split('?')[0]}`, res, Array.isArray(body) ? `${body.length} rows` : JSON.stringify(body).slice(0, 70));
}

console.log('\n=== D. Same, UNAUTHENTICATED (anon key only) ===');
for (const t of ['tasks_due_date_backup?select=*', 'event_individual_access_backup_000014?select=*',
                 'people?select=id,email', 'tasks?select=id']) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${t}`, { headers: { apikey: ANON } });
  const body = await res.json().catch(() => []);
  log(`ANON GET ${t.split('?')[0]}`, res, Array.isArray(body) ? `${body.length} rows` : JSON.stringify(body).slice(0, 70));
}

console.log('\n=== E. Anon WRITE to the unprotected backup table ===');
{
  const res = await fetch(`${SUPABASE_URL}/rest/v1/tasks_due_date_backup`, {
    method: 'POST',
    headers: { apikey: ANON, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify([{ task_id: 'QA_ANON_WRITE_20260719', due_date: 'injected-by-anon' }]),
  });
  log('ANON INSERT into tasks_due_date_backup', res, res.ok ? 'ACCEPTED - unauthenticated write' : (await res.text()).slice(0, 80));
}

console.log('\n=== F. Privilege escalation attempts ===');
{
  let res = await rest(`people?id=eq.${assoc.pid}`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ role: 'admin' }),
  });
  let b = await res.text();
  log('PATCH own people.role -> admin', res, b === '[]' ? 'denied (0 rows) - correct' : b.slice(0, 90));

  res = await rest('groups', {
    method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify([{ id: 'QA_GRP_ESCALATE', name: 'QA_ escalation probe' }]),
  });
  b = await res.text();
  log('POST groups as associate', res, res.ok ? 'ACCEPTED' : b.slice(0, 70));

  res = await rest('big_events', {
    method: 'POST', headers: { Prefer: 'return=representation' },
    body: JSON.stringify([{ id: 'QA_BE_ESCALATE', name: 'QA_ escalation probe' }]),
  });
  b = await res.text();
  log('POST big_events as associate', res, res.ok ? 'ACCEPTED' : b.slice(0, 70));
}

console.log('\n=== G. notification preference bounds (CHECK 0..30) ===');
for (const v of [-1, 31, 999999]) {
  const res = await rest('rpc/set_my_notification_preference', {
    method: 'POST',
    body: JSON.stringify({ p_category: 'task', p_notify_assigned: true, p_notify_reminder: true, p_reminder_offset_days: v }),
  });
  log(`set_my_notification_preference offset=${v}`, res, res.ok ? 'ACCEPTED' : (await res.text()).slice(0, 60));
}
