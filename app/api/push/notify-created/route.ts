import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { notifyEntityCreated } from '@/lib/push';


const ENTITY_TYPES = ['project', 'subproject', 'task', 'big_event', 'small_event'] as const;
type EntityType = (typeof ENTITY_TYPES)[number];

interface NotifyCreatedBody {
  entity_type: EntityType;
  entity_id: string;
  title: string;
  body: string;
  url: string;
}

function isValidBody(body: unknown): body is NotifyCreatedBody {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.entity_type === 'string' &&
    (ENTITY_TYPES as readonly string[]).includes(b.entity_type) &&
    typeof b.entity_id === 'string' && b.entity_id.length > 0 &&
    typeof b.title === 'string' && b.title.length > 0 &&
    typeof b.body === 'string' &&
    typeof b.url === 'string'
  );
}

// current_person_id() is the SQL-side helper (auth.uid() -> people.id); this
// is the same lookup done server-side in JS, reusing the exact pattern
// already established in app/api/resources/link-drive/route.ts and
// app/api/push/subscribe/route.ts.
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
    // actorPersonId always comes from the session, never the request body,
    // so a client can't spoof who gets excluded from their own notification.
    const actorPersonId = await resolvePersonId(supabase);
    if (!actorPersonId) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    if (!isValidBody(body)) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }

    // get_creation_recipients bypasses the owner/collaborator tables' RLS,
    // which otherwise only lets a caller see their own row -- the acting
    // person is often not the only recipient and frequently can't see the
    // others' rows under their own session.
    const { data: recipientRows, error: recipientError } = await supabase.rpc('get_creation_recipients', {
      p_entity_type: body.entity_type,
      p_entity_id: body.entity_id,
    });
    if (recipientError) {
      console.error('[notify-created] get_creation_recipients failed:', recipientError);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    const candidateIds = ((recipientRows as { person_id: string; relationship: string }[] | null) ?? [])
      .map((r) => r.person_id);

    // Each recipient's own preference decides, not a global admin toggle.
    // Being an owner of something newly created is the same experience as being
    // assigned to it later, so both are gated by the one 'assigned' preference
    // -- see 20260716000006. The distinct notification_log reasons ('created'
    // vs 'assigned') are untouched: they are the dedup key, not a setting.
    //
    // This also folds in the admin kill switch, which can only ever subtract.
    const { data: wantingRows, error: wantingError } = await supabase.rpc('people_wanting_notification', {
      p_person_ids: candidateIds,
      p_entity_type: body.entity_type,
      p_reason: 'assigned',
    });
    if (wantingError) {
      console.error('[notify-created] people_wanting_notification failed:', wantingError);
      return NextResponse.json({ ok: false }, { status: 500 });
    }

    const recipientPersonIds = ((wantingRows as { person_id: string }[] | null) ?? []).map(
      (r) => r.person_id
    );

    await notifyEntityCreated(supabase, {
      entityType: body.entity_type,
      entityId: body.entity_id,
      recipientPersonIds,
      actorPersonId,
      title: body.title,
      body: body.body,
      url: body.url,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[notify-created] POST error:', error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
