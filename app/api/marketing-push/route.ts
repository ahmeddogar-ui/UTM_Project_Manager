import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { sendWebPush } from '@/lib/webpush';

// The one opening in the wall between this app and EmPortal.
//
// EmPortal is a separate deployment on a separate account with a separate
// database. It reaches this app for exactly one thing: OS-level push. A browser
// allows one notification permission and one service worker per origin, and this
// app owns both, so EmPortal cannot hold its own subscriptions here.
//
// Recipient is keyed by EMAIL — the only identifier both systems already share.
// That is deliberate: it means neither side needs the other's ids, and in
// particular it removes any need for the one-way User.id -> people.id remap.
//
// ── Session-less, like the reminder cron ──────────────────────────────────
// No Supabase session exists for a server-to-server call, so the privileged
// reads go through the keyed SECURITY DEFINER functions added in
// 20260808000001. Still no service-role key anywhere (20260630000004).
//
// The shared key is checked TWICE and both matter:
//   - here, so the endpoint cannot be called by anyone who lacks it
//   - inside the SQL functions, so the *public* anon key alone cannot pull
//     someone's push credentials straight out of PostgREST
//
// ── Deliberately NOT notification_log ─────────────────────────────────────
// That ledger is this app's own exactly-once dedup surface. EmPortal keeps its
// own notification table and calls this once per event, so it neither needs nor
// should touch it. Same reasoning as lib/push.ts's deliverPushToPerson.

interface MarketingPushBody {
  email: string;
  title: string;
  body: string;
  url: string;
}

interface SubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

function isValidBody(value: unknown): value is MarketingPushBody {
  if (!value || typeof value !== 'object') return false;
  const b = value as Record<string, unknown>;
  return (
    typeof b.email === 'string' && b.email.includes('@') &&
    typeof b.title === 'string' && b.title.length > 0 &&
    typeof b.body === 'string' &&
    // Relative paths only. This value is handed to clients.openWindow() by
    // public/sw.js, so an absolute URL here would let a notification open any
    // site at all. '//evil.com' is protocol-relative and must be rejected too.
    typeof b.url === 'string' && b.url.startsWith('/') && !b.url.startsWith('//')
  );
}

export async function POST(request: NextRequest) {
  const key = process.env.MARKETING_PUSH_KEY;
  if (!key) {
    console.error('[marketing-push] MARKETING_PUSH_KEY is not set on this deployment');
    return NextResponse.json({ error: 'Not configured' }, { status: 503 });
  }

  if (request.headers.get('Authorization') !== `Bearer ${key}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (!isValidBody(payload)) {
    return NextResponse.json(
      { error: 'Expected { email, title, body, url }, url must be a relative path' },
      { status: 400 }
    );
  }

  const { email, title, body, url } = payload;

  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const { data, error } = await supabase.rpc('get_push_subscriptions_for_email', {
    p_key: key,
    p_email: email,
  });

  if (error) {
    console.error('[marketing-push] get_push_subscriptions_for_email failed:', error);
    return NextResponse.json({ error: 'Lookup failed' }, { status: 500 });
  }

  const subscriptions = (data ?? []) as SubscriptionRow[];

  // No devices is a normal outcome, not an error: the person may never have
  // enabled notifications, or may not exist / be revoked — the function returns
  // nothing in every one of those cases. 200 so EmPortal does not retry.
  if (subscriptions.length === 0) {
    return NextResponse.json({ attempted: 0, delivered: 0 });
  }

  const encoded = JSON.stringify({ title, body, url });

  const outcomes = await Promise.all(
    subscriptions.map(async (sub) => {
      try {
        const status = await sendWebPush(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          encoded
        );

        // 404/410: the push service has permanently dropped this endpoint
        // (RFC 8030). Prune it, or it is retried on every send forever.
        if (status === 404 || status === 410) {
          const { error: deleteError } = await supabase.rpc('delete_push_subscription_keyed', {
            p_key: key,
            p_endpoint: sub.endpoint,
          });
          if (deleteError) {
            console.error('[marketing-push] prune failed:', deleteError);
          }
          return false;
        }

        if (status >= 400) {
          // 403 specifically means the VAPID signature did not match the key
          // this subscription was created with — i.e. a rotated keypair, which
          // PushSubscribeButton repairs on that device's next page load.
          console.error(`[marketing-push] push service returned ${status} for ${sub.endpoint}`);
          return false;
        }

        return true;
      } catch (err) {
        console.error('[marketing-push] sendWebPush failed:', err);
        return false;
      }
    })
  );

  return NextResponse.json({
    attempted: subscriptions.length,
    delivered: outcomes.filter(Boolean).length,
  });
}
