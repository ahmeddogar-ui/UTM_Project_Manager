import { qa } from './qa-env';

/**
 * Identity-scoped PostgREST harness.
 *
 * The earlier suite reached the database with a service-role key held in
 * tests/.qa-env.json. That key is not in this checkout (and per WEBPUSH.md the
 * project deliberately has no service-role key anywhere), so every call here is
 * made as a REAL SIGNED-IN USER with their own JWT — the same credential the
 * browser holds.
 *
 * That is a constraint worth stating precisely, because it changes what a
 * result means:
 *
 *  - Every read and write below passes through RLS. Nothing is bypassed.
 *  - `lead` is a team_lead, and is_team_lead() short-circuits nearly every
 *    policy in this schema, so it is a usable stand-in for an unrestricted
 *    client when ARRANGING fixtures and ASSERTING state.
 *  - `groups` and `group_members` have unfiltered SELECT policies
 *    (auth.role() = 'authenticated'), so absence assertions against those two
 *    tables are sound: a missing row is genuinely missing, not hidden.
 *  - `assoc` / `twin` are genuine associates. They are the identities that
 *    prove a permission boundary; `lead` can never prove one, because it
 *    passes everything.
 *  - `anon` holds the anon key with no session at all.
 */

export type Identity = 'lead' | 'assoc' | 'twin' | 'anon';

const EMAIL: Record<Exclude<Identity, 'anon'>, string> = {
  lead: 'qa.lead.20260719@utmsu.ca',
  assoc: 'qa.assoc.20260719@utmsu.ca',
  twin: 'qa.twin.20260719@utmsu.ca',
};

export const PID = {
  lead: 'QA_LEAD_20260719',
  assoc: 'QA_ASSOC_20260719',
  twin: 'QA_TWIN_20260719',
} as const;

export const NAME = {
  lead: 'QA_Lead 20260719',
  // assoc and twin deliberately share a display name — this is the controlled
  // reproduction of the live MBR-015/MBR-016 "Caroline Gombalova" collision.
  assoc: 'QA_Associate 20260719',
  twin: 'QA_Associate 20260719',
} as const;

const tokens = new Map<string, Promise<string>>();

function tokenFor(id: Exclude<Identity, 'anon'>): Promise<string> {
  const cached = tokens.get(id);
  if (cached) return cached;
  const p = (async () => {
    const r = await fetch(`${qa.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: qa.ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: EMAIL[id], password: qa.password }),
    });
    const j = await r.json();
    if (!r.ok || !j.access_token) {
      throw new Error(`QA sign-in failed for ${id} (${EMAIL[id]}): ${JSON.stringify(j)}`);
    }
    return j.access_token as string;
  })();
  tokens.set(id, p);
  return p;
}

export interface Res {
  status: number;
  ok: boolean;
  /** Parsed JSON when the body was JSON, else null. */
  json: any;
  text: string;
  /** PostgREST error code (e.g. '42501' = RLS refusal, '23505' = unique). */
  code: string | null;
  message: string | null;
}

/** One PostgREST call as a given identity. Never throws on HTTP status. */
export async function call(id: Identity, path: string, init: RequestInit = {}): Promise<Res> {
  const headers: Record<string, string> = {
    apikey: qa.ANON,
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {}),
  };
  if (id !== 'anon') headers.Authorization = `Bearer ${await tokenFor(id)}`;

  const r = await fetch(`${qa.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
  const text = await r.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* non-JSON body (empty 204, HTML error page) */
  }
  return {
    status: r.status,
    ok: r.ok,
    json,
    text,
    code: json && !Array.isArray(json) ? (json.code ?? null) : null,
    message: json && !Array.isArray(json) ? (json.message ?? null) : null,
  };
}

export const get = (id: Identity, path: string) => call(id, path);

export const insert = (id: Identity, table: string, rows: unknown[] | unknown, prefer = 'return=representation') =>
  call(id, table, {
    method: 'POST',
    headers: { Prefer: prefer },
    body: JSON.stringify(Array.isArray(rows) ? rows : [rows]),
  });

export const patch = (id: Identity, path: string, body: unknown, prefer = 'return=representation') =>
  call(id, path, { method: 'PATCH', headers: { Prefer: prefer }, body: JSON.stringify(body) });

export const del = (id: Identity, path: string, prefer = 'return=representation') =>
  call(id, path, { method: 'DELETE', headers: { Prefer: prefer } });

export const rpc = (id: Identity, fn: string, args: unknown = {}) =>
  call(id, `rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });

/** Rows as an array (empty array when the read returned nothing or errored). */
export async function rows(id: Identity, path: string): Promise<any[]> {
  const r = await get(id, path);
  return Array.isArray(r.json) ? r.json : [];
}

/** True when a write was refused by RLS rather than by a constraint. */
export const isRlsRefusal = (r: Res) =>
  r.status === 401 || r.status === 403 || r.code === '42501';

/**
 * A DELETE that touched no rows returns 200/204 with an empty body under RLS —
 * indistinguishable from success unless the representation is requested. This
 * returns how many rows the statement actually affected.
 */
export async function deletedCount(id: Identity, path: string): Promise<number> {
  const r = await del(id, path);
  return Array.isArray(r.json) ? r.json.length : 0;
}

export async function patchedCount(id: Identity, path: string, body: unknown): Promise<number> {
  const r = await patch(id, path, body);
  return Array.isArray(r.json) ? r.json.length : 0;
}
