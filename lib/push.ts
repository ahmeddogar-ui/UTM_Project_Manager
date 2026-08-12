import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendWebPush } from './webpush';

// Delivery is now Web-Crypto based (lib/webpush.ts), not the Node-only `web-push`
// package — that is what lets these routes run on Cloudflare Workers. VAPID keys
// are read lazily inside sendWebPush, so importing this module has no crypto side
// effects at build time.

interface PushPayload {
  title: string;
  body: string;
  url: string;
}

interface NotifyMeta {
  entityType: string;
  entityId: string;
  reason: string;
}

interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** What one delivery attempt actually did. `delivered` counts endpoints the
 *  push service accepted — the only number that means a person was reached. */
export interface DeliveryResult {
  /** Devices on record for this person at send time. */
  attempted: number;
  /** Of those, how many the push service accepted (2xx). */
  delivered: number;
}

/**
 * Sends one push notification to one person, honoring notification_log's
 * exactly-once guarantee. All privileged reads/writes go through the
 * SECURITY DEFINER functions from 20260705000003 — no service-role key.
 *
 * Returns true only when the notification reached at least one device.
 *
 * The log row is claimed BEFORE delivery on purpose — it is what stops two
 * concurrent senders both pushing — but it is now RELEASED again if delivery
 * reached nobody. Previously it was not, so any of these permanently silenced
 * that notification for that person: no device registered yet, a rotated
 * subscription, a 403 from a stale VAPID key, a network failure. See
 * 20260804000001 for the full account.
 */
export async function sendPushToPerson(
  supabase: SupabaseClient,
  personId: string,
  payload: PushPayload,
  meta: NotifyMeta
): Promise<boolean> {
  const { data: isNewAttempt, error: logError } = await supabase.rpc('log_notification_attempt', {
    p_person_id: personId,
    p_entity_type: meta.entityType,
    p_entity_id: meta.entityId,
    p_reason: meta.reason,
  });

  if (logError) {
    console.error('[sendPushToPerson] log_notification_attempt failed:', logError);
    return false;
  }
  if (!isNewAttempt) return false; // already sent for this (person, entity, reason)

  const { attempted, delivered } = await deliverPushToPerson(supabase, personId, payload);
  if (delivered > 0) return true;

  // Nothing arrived, so nothing was sent. Give the slot back rather than
  // recording a delivery that did not happen — otherwise this person can never
  // be told about this entity again, including after they enable notifications.
  const { error: clearError } = await supabase.rpc('clear_notification_attempt', {
    p_person_id: personId,
    p_entity_type: meta.entityType,
    p_entity_id: meta.entityId,
    p_reason: meta.reason,
  });
  if (clearError) {
    // The slot stays burned. Loud, because the consequence is silent and
    // permanent: this person will not be told about this entity again.
    console.error(
      `[sendPushToPerson] delivered 0/${attempted} to ${personId} for ` +
      `${meta.entityType}:${meta.entityId} (${meta.reason}) and could not release ` +
      `the notification_log slot — it will not be retried:`,
      clearError
    );
  } else if (attempted === 0) {
    console.warn(
      `[sendPushToPerson] ${personId} has no registered devices; ` +
      `${meta.entityType}:${meta.entityId} (${meta.reason}) will be retried later`
    );
  }
  return false;
}

/**
 * Fetches a person's devices and pushes to each, pruning any the push service
 * has dropped (404/410). This is the delivery half of sendPushToPerson without
 * the notification_log dedup gate.
 *
 * Exposed on its own so the marketing section can reuse the PM tool's single
 * push pipe (one origin => one service worker + one VAPID keypair, so it cannot
 * have its own subscription) WITHOUT writing to notification_log — marketing
 * keeps its own in-app notification ledger and its own once-per-event call
 * sites. See marketing/lib/host-push.ts.
 */
export async function deliverPushToPerson(
  supabase: SupabaseClient,
  personId: string,
  payload: PushPayload
): Promise<DeliveryResult> {
  const { data: subscriptions, error: subsError } = await supabase.rpc('get_push_subscriptions_for_person', {
    p_person_id: personId,
  });

  if (subsError) {
    console.error('[deliverPushToPerson] get_push_subscriptions_for_person failed:', subsError);
    return { attempted: 0, delivered: 0 };
  }
  if (!subscriptions || subscriptions.length === 0) return { attempted: 0, delivered: 0 };

  const rows = subscriptions as PushSubscriptionRow[];
  const body = JSON.stringify(payload);
  const outcomes = await Promise.all(
    rows.map(async (sub) => {
      try {
        const status = await sendWebPush(
          { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth },
          body
        );
        // 404 Not Found / 410 Gone: the push service has permanently dropped this
        // endpoint. Prune it (RFC 8030) via the SECURITY DEFINER function.
        if (status === 404 || status === 410) {
          const { error: deleteError } = await supabase.rpc('delete_push_subscription', {
            p_endpoint: sub.endpoint,
          });
          if (deleteError) console.error('[deliverPushToPerson] delete_push_subscription failed:', deleteError);
          return false;
        }
        if (status >= 400) {
          // 403 in particular means the VAPID signature did not match the key
          // this subscription was created with — a rotated keypair, which
          // PushSubscribeButton repairs on the device's next page load.
          console.error(`[deliverPushToPerson] push service returned ${status} for ${sub.endpoint}`);
          return false;
        }
        return true;
      } catch (err) {
        console.error('[deliverPushToPerson] sendWebPush failed:', err);
        return false;
      }
    })
  );

  return { attempted: rows.length, delivered: outcomes.filter(Boolean).length };
}

/**
 * Fans a "created" notification out to every recipient except the actor.
 * Used by the notify-created route immediately after a client-side insert
 * succeeds (see app/api/push/notify-created/route.ts).
 */
export async function notifyEntityCreated(
  supabase: SupabaseClient,
  params: {
    entityType: string;
    entityId: string;
    recipientPersonIds: string[];
    actorPersonId: string;
    title: string;
    body: string;
    url: string;
    /** Defaults to 'created'. Pass 'assigned' for owner-change notifications --
     *  it keys notification_log's exactly-once guarantee, so using the wrong
     *  one would let a creation notification suppress a later assignment. */
    reason?: string;
  }
): Promise<void> {
  const recipients = Array.from(new Set(params.recipientPersonIds)).filter(
    (id) => id && id !== params.actorPersonId
  );

  await Promise.all(
    recipients.map((personId) =>
      sendPushToPerson(
        supabase,
        personId,
        { title: params.title, body: params.body, url: params.url },
        { entityType: params.entityType, entityId: params.entityId, reason: params.reason ?? 'created' }
      )
    )
  );
}
