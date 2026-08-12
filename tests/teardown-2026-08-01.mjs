// Teardown for the 2026-08-01 groups / projects / my-work pass.
//
// Removes ONLY the prefixes this pass created. It deliberately does NOT touch
// the older QA fixtures (QA_T*_20260719, QA_BE_EDIT, QA_SE2_20260719, the QA
// people accounts, …) — tests/teardown.sql owns those, and workflows.spec.ts
// still leans on some of them.
//
//   node tests/teardown-2026-08-01.mjs
//
// Soft-deleted rows are restored before deletion: every *_delete policy is
// written over live rows, so a DELETE cannot see a row whose deleted_at is set.
import fs from 'node:fs';

const cfg = JSON.parse(fs.readFileSync(new URL('./.qa-env.json', import.meta.url), 'utf8'));
const { SUPABASE_URL: U, ANON: A, password: PW } = cfg;

const PREFIXES = [
  'QA_G8',      // groups API pass (covers QA_G8_*, QA_G8UI_*, QA_G8PERM_*, QA_G8RT_*, QA_G8R_*)
  'QA_P8',      // projects pass
  'QA_MW',      // my-work pass (covers QA_MWP_* recon)
  'QA_SD8',     // soft-delete probe
  'QA_CAPTEST', // capability probe
];

const token = async (email) => {
  const r = await fetch(`${U}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: A, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PW }),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error(`sign-in failed: ${JSON.stringify(j)}`);
  return j.access_token;
};

const T = await token('qa.lead.20260719@utmsu.ca');
const call = async (p, init = {}) => {
  const r = await fetch(`${U}/rest/v1/${p}`, {
    ...init,
    headers: { apikey: A, Authorization: `Bearer ${T}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const t = await r.text();
  let j = null; try { j = t ? JSON.parse(t) : null; } catch {}
  return { status: r.status, json: j, text: t.slice(0, 200) };
};

// 1. Restore anything soft-deleted, or it cannot be removed.
const trash = (await call('rpc/get_my_recently_deleted', { method: 'POST', body: '{}' })).json || [];
for (const t of trash) {
  if (PREFIXES.some(p => String(t.entity_id).startsWith(p))) {
    await call('rpc/restore_deleted_batch', { method: 'POST', body: JSON.stringify({ p_batch: t.batch }) });
    console.log(`restored batch for ${t.entity_id}`);
  }
}

// 2. Delete children before parents; break the deliberate task->group FK first.
const report = [];
for (const P of PREFIXES) {
  const steps = [
    ['tasks (unassign group)', `tasks?owner_group_id=like.${P}*`, 'PATCH', { owner_group: null, owner_group_id: null }],
    ['tasks by id',            `tasks?id=like.${P}*`, 'DELETE'],
    ['tasks by event',         `tasks?event_id=like.${P}*`, 'DELETE'],
    ['tasks by project',       `tasks?project_id=like.${P}*`, 'DELETE'],
    ['project_item_owners',    `project_item_owners?person_id=like.${P}*`, 'DELETE'],
    ['project_items',          `project_items?root_project_id=like.${P}*`, 'DELETE'],
    ['event_visibility',       `event_visibility?group_id=like.${P}*`, 'DELETE'],
    ['event_visibility',       `event_visibility?event_id=like.${P}*`, 'DELETE'],
    ['project_visibility',     `project_visibility?group_id=like.${P}*`, 'DELETE'],
    ['project_visibility',     `project_visibility?project_id=like.${P}*`, 'DELETE'],
    ['event_individual_access',`event_individual_access?event_id=like.${P}*`, 'DELETE'],
    ['project_individual_access', `project_individual_access?project_id=like.${P}*`, 'DELETE'],
    ['notification_log',       `notification_log?entity_id=like.${P}*`, 'DELETE'],
    ['group_members',          `group_members?group_id=like.${P}*`, 'DELETE'],
    ['groups',                 `groups?id=like.${P}*`, 'DELETE'],
    ['small_events',           `small_events?id=like.${P}*`, 'DELETE'],
    ['big_events',             `big_events?id=like.${P}*`, 'DELETE'],
    ['projects',               `projects?id=like.${P}*`, 'DELETE'],
  ];
  for (const [label, path, method, body] of steps) {
    const r = await call(path, { method, headers: { Prefer: 'return=representation' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const n = Array.isArray(r.json) ? r.json.length : 0;
    if (n > 0) report.push(`${P.padEnd(10)} ${label.padEnd(26)} ${n}`);
    if (r.status >= 400) report.push(`${P.padEnd(10)} ${label.padEnd(26)} ERROR ${r.status} ${r.text}`);
  }
}

// 3. Groups created through the UI carry a sequence id (G-NNN), not a prefix,
//    so they are found by name instead — the only handle they have.
for (const P of PREFIXES) {
  const stray = (await call(`groups?name=like.${P}*&select=id,name`)).json || [];
  for (const g of stray) {
    await call(`tasks?owner_group_id=eq.${g.id}`, { method: 'PATCH', body: JSON.stringify({ owner_group: null, owner_group_id: null }) });
    await call(`group_members?group_id=eq.${g.id}`, { method: 'DELETE' });
    await call(`groups?id=eq.${g.id}`, { method: 'DELETE' });
    report.push(`${P.padEnd(10)} group by name             ${g.id} "${g.name}"`);
  }
}

console.log(report.length ? report.join('\n') : 'nothing to remove');

// 4. Verify.
console.log('\n--- residue check ---');
let clean = true;
for (const [table, col] of [['groups', 'id'], ['group_members', 'group_id'], ['projects', 'id'],
                            ['project_items', 'root_project_id'], ['small_events', 'id'],
                            ['big_events', 'id'], ['tasks', 'id'], ['event_visibility', 'event_id'],
                            ['project_visibility', 'project_id']]) {
  for (const P of PREFIXES) {
    const left = (await call(`${table}?${col}=like.${P}*&select=${col}`)).json || [];
    if (left.length) { clean = false; console.log(`LEFT: ${table}.${col} ${P}* -> ${left.length}`); }
  }
}
const namedGroups = (await call(`groups?select=id,name`)).json || [];
const leftover = namedGroups.filter(g => PREFIXES.some(p => String(g.name).startsWith(p)));
if (leftover.length) { clean = false; console.log('LEFT: groups by name ->', leftover.map(g => g.id).join(', ')); }

console.log(clean ? 'clean — no residue from this pass' : 'RESIDUE REMAINS (see above)');
