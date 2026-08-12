import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';


interface SubscribeBody {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  /** The endpoint this one replaces, when the browser rotated the subscription
   *  (public/sw.js `pushsubscriptionchange`). Optional: a first-time subscribe
   *  and the page-load re-sync both omit it. */
  oldEndpoint?: string;
}

function isValidSubscribeBody(body: unknown): body is SubscribeBody {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  if (typeof b.endpoint !== 'string' || b.endpoint.length === 0) return false;
  if (b.oldEndpoint !== undefined && typeof b.oldEndpoint !== 'string') return false;
  if (!b.keys || typeof b.keys !== 'object') return false;
  const keys = b.keys as Record<string, unknown>;
  return typeof keys.p256dh === 'string' && keys.p256dh.length > 0
    && typeof keys.auth === 'string' && keys.auth.length > 0;
}

interface UnsubscribeBody {
  endpoint: string;
}

function isValidUnsubscribeBody(body: unknown): body is UnsubscribeBody {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  return typeof b.endpoint === 'string' && b.endpoint.length > 0;
}

// current_person_id() is the SQL-side helper (auth.uid() -> people.id); this
// is the same lookup done server-side in JS, reusing the exact pattern
// already established in app/api/resources/link-drive/route.ts.
async function resolvePersonId(supabase: ReturnType<typeof createClient>): Promise<string | null> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: person } = await supabase
    .from('people')
    .select('id')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  return person?.id ?? null;
}

export async function POST(request: NextRequest) {
  const supabase = createClient();

  try {
    const personId = await resolvePersonId(supabase);
    if (!personId) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!isValidSubscribeBody(body)) {
      return NextResponse.json({ error: 'Invalid subscription body.' }, { status: 400 });
    }

    const { error } = await supabase
      .from('push_subscriptions')
      .upsert(
        {
          person_id: personId,
          endpoint: body.endpoint,
          p256dh: body.keys.p256dh,
          auth: body.keys.auth,
        },
        { onConflict: 'endpoint' }
      );

    if (error) {
      console.error('[push/subscribe] upsert failed:', error);
      return NextResponse.json({ error: 'Failed to save subscription.' }, { status: 500 });
    }

    // Retire the endpoint this one replaced. Without this the dead row survives
    // until some later push happens to 410 against it, so every notification in
    // between is sent twice: once into the void, once to the live device.
    // Scoped to person_id for the same reason DELETE below is.
    if (body.oldEndpoint && body.oldEndpoint !== body.endpoint) {
      const { error: pruneError } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', body.oldEndpoint)
        .eq('person_id', personId);
      // Not fatal: the new subscription is already saved, which is the part
      // that matters. A surviving stale row costs a wasted push, not a lost one.
      if (pruneError) console.error('[push/subscribe] stale endpoint prune failed:', pruneError);
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[push/subscribe] POST error:', error);
    const message = error instanceof Error ? error.message : 'Failed to save subscription.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const supabase = createClient();

  try {
    const personId = await resolvePersonId(supabase);
    if (!personId) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!isValidUnsubscribeBody(body)) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }

    // Scoped to person_id in addition to RLS, so a mismatched endpoint
    // (already reassigned to someone else) can't be deleted out from
    // under them by this request.
    const { error } = await supabase
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', body.endpoint)
      .eq('person_id', personId);

    if (error) {
      console.error('[push/subscribe] delete failed:', error);
      return NextResponse.json({ error: 'Failed to remove subscription.' }, { status: 500 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[push/subscribe] DELETE error:', error);
    const message = error instanceof Error ? error.message : 'Failed to remove subscription.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
