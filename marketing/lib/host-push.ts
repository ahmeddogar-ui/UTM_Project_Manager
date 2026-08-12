import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { deliverPushToPerson } from '@/lib/push';

// Sends marketing's OS-level push through the PM tool's single web-push pipe.
//
// WHY A BRIDGE AT ALL: a browser PushSubscription is bound to one
// applicationServerKey per service-worker registration, and one origin can only
// register one service worker. The PM tool already owns both. So marketing cannot
// have its own subscription — its notifications go out through the PM tool's,
// which is keyed by people.id.
//
// Now that identity is unified, a marketing recipient's "User".id *is* their
// people.id, so this is a direct call. (Before unification it had to resolve the
// recipient's email in Neon and join it against `people` — that hop is gone.)
//
// Legacy rows written before the id remap still carry cuid ids; those simply
// resolve to no subscriptions and no push is sent, which is the desired
// degradation rather than an error.
//
// DELIBERATELY NOT notification_log: that ledger is the PM tool's push-dedup and
// notification-config surface. Marketing has its own in-app Notification table and
// calls this once per event, so it neither needs nor should touch that ledger.
//
// Best-effort: failures return quietly so a push problem never breaks the
// notification write that triggered it.
export async function sendMarketingPushToUser(
  personId: string,
  payload: { title: string; body: string; url: string }
): Promise<void> {
  try {
    // Authenticated as the acting user (they cleared the Supabase gate to reach
    // /marketing). get_push_subscriptions_for_person is SECURITY DEFINER, so it
    // reads the *recipient's* devices without needing a service-role key.
    const supabase = createClient();
    await deliverPushToPerson(supabase, personId, payload);
  } catch (err) {
    console.error('[marketing host-push] bridge failed:', err);
  }
}
