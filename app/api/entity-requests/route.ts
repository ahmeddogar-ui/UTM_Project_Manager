import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { findPersonByEmail } from '@/lib/auth/person';
import {
  getRequestSummaries,
  getRequestsCreatedSince,
  searchRequests,
  type MarketingRequestSummary,
} from '@/lib/marketing-db';

/**
 * Marketing requests raised for an event or project.
 *
 * ── The two halves, and why they are separate ───────────────────────────────
 *
 * The LINK lives in this application's database (entity_marketing_requests).
 * The REQUEST lives in the marketing application's database. Neither knows
 * about the other, so this route is the only place they meet: it reads link
 * rows through RLS as the signed-in person, then fetches the matching request
 * summaries read-only.
 *
 * ── Automatic linking ───────────────────────────────────────────────────────
 *
 * The marketing request form belongs to another codebase and cannot be asked
 * to carry an event id through it. So instead of threading context through
 * somebody else's form, intent is recorded here — "pressed New request while
 * looking at Frosh Week" — and matched afterwards against requests that person
 * created since. In practice the window contains exactly one request: the one
 * they just filled in.
 *
 * It is a heuristic, and it is bounded like one: thirty minutes, most recent
 * intent only, consumed once. The failure mode is a request that does not
 * attach itself, which the "Attach existing" picker fixes in one click. The
 * failure mode it must NOT have is attaching the wrong thing, which is why the
 * window is short and the context row is deleted the moment it is used.
 */

export const dynamic = 'force-dynamic';

const LINK_WINDOW_MINUTES = 30;

type EntityType = 'big_event' | 'small_event' | 'project' | 'subproject';

const ENTITY_TYPES: EntityType[] = ['big_event', 'small_event', 'project', 'subproject'];

const isEntityType = (v: string | null): v is EntityType =>
  v !== null && ENTITY_TYPES.includes(v as EntityType);

/** The signed-in person's `people.id`, or null if they have no seat. */
async function currentPerson(supabase: ReturnType<typeof createClient>) {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const person = await findPersonByEmail(supabase, user.email);
  if (!person || person.status === 'revoked') return null;
  // The email travels with the person: the marketing database still holds
  // legacy user ids for some people, so matching their requests needs it.
  return { ...person, email: user.email ?? null };
}

// GET /api/entity-requests?entityType=big_event&entityId=BE-001
//   ?search=... instead returns candidates for the attach picker.
export async function GET(request: NextRequest) {
  const supabase = createClient();
  const person = await currentPerson(supabase);
  if (!person) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const search = searchParams.get('search');

  if (search !== null) {
    // Any request, by anybody — see the note on searchRequests. The caller is
    // still required to be a signed-in, non-revoked member.
    const candidates = await searchRequests(search.trim());
    return NextResponse.json({ requests: candidates });
  }

  const entityType = searchParams.get('entityType');
  const entityId = searchParams.get('entityId');
  if (!isEntityType(entityType) || !entityId) {
    return NextResponse.json({ error: 'entityType and entityId are required.' }, { status: 400 });
  }

  await consumePendingContext(supabase, person.id, person.email, entityType, entityId);

  // RLS decides this: a link row is readable only by someone who can see the
  // entity it hangs off. No entity permission check is repeated here, because
  // repeating it in application code is how the two drift apart.
  const { data: links, error } = await supabase
    .from('entity_marketing_requests')
    .select('id, request_id, linked_at, linked_by')
    .eq('entity_type', entityType)
    .eq('entity_id', entityId);

  if (error) {
    console.error('[entity-requests] link read failed:', error);
    return NextResponse.json({ error: 'Could not load requests.' }, { status: 500 });
  }
  if (!links || links.length === 0) return NextResponse.json({ requests: [] });

  const summaries = await getRequestSummaries(links.map(l => l.request_id));
  const linkByRequest = new Map(links.map(l => [l.request_id, l]));

  // A request the marketing database no longer has is dropped rather than
  // rendered as a broken row. The link row stays: deleting it here would mean
  // a read request quietly performing a write, and a transient outage of the
  // other database would erase real links.
  const requests = summaries.map((r: MarketingRequestSummary) => ({
    ...r,
    linkId: linkByRequest.get(r.id)?.id ?? null,
    linkedAt: linkByRequest.get(r.id)?.linked_at ?? null,
  }));

  return NextResponse.json({ requests });
}

/**
 * Match a recorded intent against what the person actually created.
 *
 * Runs on every read of the section, which is what makes it feel automatic:
 * you press the button, fill in the form in the other tab, come back, and it
 * is already there.
 */
async function consumePendingContext(
  supabase: ReturnType<typeof createClient>,
  personId: string,
  personEmail: string | null,
  entityType: EntityType,
  entityId: string,
) {
  const { data: context } = await supabase
    .from('marketing_link_context')
    .select('entity_type, entity_id, opened_at')
    .eq('person_id', personId)
    .maybeSingle();

  if (!context) return;
  if (context.entity_type !== entityType || context.entity_id !== entityId) return;

  const openedAt = new Date(context.opened_at);
  const expired = Date.now() - openedAt.getTime() > LINK_WINDOW_MINUTES * 60_000;
  if (expired) {
    await supabase.from('marketing_link_context').delete().eq('person_id', personId);
    return;
  }

  const created = await getRequestsCreatedSince(personId, personEmail, openedAt.toISOString());
  if (created.length === 0) return;

  // Upsert semantics come from the unique constraint: a request already
  // attached here is ignored rather than duplicated.
  const { error } = await supabase
    .from('entity_marketing_requests')
    .upsert(
      created.map(r => ({
        entity_type: entityType,
        entity_id: entityId,
        request_id: r.id,
        linked_by: personId,
      })),
      { onConflict: 'entity_type,entity_id,request_id', ignoreDuplicates: true },
    );

  if (error) {
    console.error('[entity-requests] auto-link failed:', error);
    return; // Leave the context in place; the next load can try again.
  }

  await supabase.from('marketing_link_context').delete().eq('person_id', personId);
}

// POST /api/entity-requests
//   { action: 'intent',  entityType, entityId }            record "creating one for this"
//   { action: 'attach',  entityType, entityId, requestId } link one by hand
export async function POST(request: NextRequest) {
  const supabase = createClient();
  const person = await currentPerson(supabase);
  if (!person) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });

  const body = await request.json().catch(() => null);
  const entityType = body?.entityType;
  const entityId = body?.entityId;
  if (!isEntityType(entityType) || typeof entityId !== 'string' || !entityId) {
    return NextResponse.json({ error: 'entityType and entityId are required.' }, { status: 400 });
  }

  if (body.action === 'intent') {
    const { error } = await supabase
      .from('marketing_link_context')
      .upsert(
        { person_id: person.id, entity_type: entityType, entity_id: entityId, opened_at: new Date().toISOString() },
        { onConflict: 'person_id' },
      );
    if (error) {
      console.error('[entity-requests] intent write failed:', error);
      return NextResponse.json({ error: 'Could not start that.' }, { status: 500 });
    }
    return NextResponse.json({ ok: true });
  }

  if (body.action === 'attach') {
    if (typeof body.requestId !== 'string' || !body.requestId) {
      return NextResponse.json({ error: 'requestId is required.' }, { status: 400 });
    }
    const { error } = await supabase
      .from('entity_marketing_requests')
      .upsert(
        { entity_type: entityType, entity_id: entityId, request_id: body.requestId, linked_by: person.id },
        { onConflict: 'entity_type,entity_id,request_id', ignoreDuplicates: true },
      );
    if (error) {
      console.error('[entity-requests] attach failed:', error);
      return NextResponse.json({ error: 'Could not attach that request.' }, { status: 403 });
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Unknown action.' }, { status: 400 });
}

// DELETE /api/entity-requests?linkId=...
export async function DELETE(request: NextRequest) {
  const supabase = createClient();
  const person = await currentPerson(supabase);
  if (!person) return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });

  const linkId = new URL(request.url).searchParams.get('linkId');
  if (!linkId) return NextResponse.json({ error: 'linkId is required.' }, { status: 400 });

  // RLS decides whether this is allowed. A refusal changes zero rows rather
  // than erroring, so the count is what gets checked — the same guard every
  // write in lib/store.tsx uses.
  const { data, error } = await supabase
    .from('entity_marketing_requests')
    .delete()
    .eq('id', linkId)
    .select('id');

  if (error) {
    console.error('[entity-requests] unlink failed:', error);
    return NextResponse.json({ error: 'Could not remove that link.' }, { status: 500 });
  }
  if (!data || data.length === 0) {
    return NextResponse.json({ error: 'You cannot remove that link.' }, { status: 403 });
  }
  return NextResponse.json({ ok: true });
}
