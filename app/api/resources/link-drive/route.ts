import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

const ENTITY_TYPES = ['big_event', 'small_event', 'project', 'subproject'] as const;
type EntityType = (typeof ENTITY_TYPES)[number];

interface LinkDriveBody {
  entity_type: EntityType;
  entity_id: string;
  file_id: string;
  file_name: string;
  mime_type: string;
  icon_url: string;
  web_view_link: string;
}

function isValidBody(body: unknown): body is LinkDriveBody {
  if (!body || typeof body !== 'object') return false;
  const b = body as Record<string, unknown>;
  return (
    typeof b.entity_type === 'string' &&
    (ENTITY_TYPES as readonly string[]).includes(b.entity_type) &&
    typeof b.entity_id === 'string' && b.entity_id.length > 0 &&
    typeof b.file_id === 'string' && b.file_id.length > 0 &&
    typeof b.file_name === 'string' && b.file_name.length > 0 &&
    typeof b.mime_type === 'string' &&
    typeof b.icon_url === 'string' &&
    typeof b.web_view_link === 'string' && b.web_view_link.length > 0
  );
}

async function isOwner(
  supabase: ReturnType<typeof createClient>,
  entityType: EntityType,
  entityId: string,
  personId: string
): Promise<boolean> {
  // Subprojects defer to the database's own rule rather than re-deriving it
  // here. can_write_project_item (20260805000001) already resolves ownership of
  // the item, of any subproject above it, and of the root project -- including
  // ownership held through a group. Hand-rolling that in TypeScript is how the
  // event and project branches below drifted from unified_resources_write in
  // the first place (CLOSEOUT §7c).
  if (entityType === 'subproject') {
    const { data, error } = await supabase.rpc('can_write_project_item', { check_item_id: entityId });
    if (error) {
      console.error('[link-drive] can_write_project_item failed:', error);
      return false;
    }
    return data === true;
  }

  if (entityType === 'project') {
    const { data } = await supabase
      .from('project_individual_access')
      .select('person_id')
      .eq('project_id', entityId)
      .eq('person_id', personId)
      .eq('relationship', 'owner')
      .maybeSingle();
    return !!data;
  }

  const eventType = entityType === 'big_event' ? 'big' : 'small';
  const { data } = await supabase
    .from('event_individual_access')
    .select('person_id')
    .eq('event_id', entityId)
    .eq('event_type', eventType)
    .eq('person_id', personId)
    .eq('relationship', 'owner')
    .maybeSingle();
  return !!data;
}

export async function POST(request: NextRequest) {
  const supabase = createClient();

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: 'Not authenticated.' }, { status: 401 });
    }

    const { data: person } = await supabase
      .from('people')
      .select('id, role')
      .eq('auth_user_id', user.id)
      .maybeSingle();

    // Matches is_org_member(): admin, editor, associate. 'team_lead' is
    // accepted too so a row that predates the 20260811000001 rename does not
    // lock its owner out mid-deploy.
    if (!person || !['admin', 'editor', 'team_lead', 'associate'].includes(person.role)) {
      return NextResponse.json({ error: 'Only admins, editors and associates can link Drive files.' }, { status: 403 });
    }

    const body = await request.json().catch(() => null);
    if (!isValidBody(body)) {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }

    const ownsEntity = await isOwner(supabase, body.entity_type, body.entity_id, person.id);
    if (!ownsEntity) {
      return NextResponse.json({ error: 'Only an owner of this item can link Drive files.' }, { status: 403 });
    }

    const { error: insertError } = await supabase.from('unified_resources').insert({
      entity_type: body.entity_type,
      entity_id: body.entity_id,
      label: body.file_name,
      url: body.web_view_link,
      resource_type: 'drive_file',
      drive_file_id: body.file_id,
      drive_file_name: body.file_name,
      drive_mime_type: body.mime_type,
      drive_icon_url: body.icon_url,
      drive_web_view_link: body.web_view_link,
    });

    if (insertError) {
      console.error('[link-drive] insert failed:', insertError);
      return NextResponse.json(
        { error: 'The file was shared on Drive but could not be recorded. Please try linking it again.' },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('link-drive error:', JSON.stringify(error, Object.getOwnPropertyNames(error)));
    const message = error instanceof Error ? error.message : 'Failed to link Drive file.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
