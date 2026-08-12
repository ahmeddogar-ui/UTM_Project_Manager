import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import {
  NotificationPreferences,
  type PreferenceRow,
  type KillSwitchRow,
} from '@/components/shared/NotificationPreferences';

// Every member, not just admins. This page used to notFound() for non-admins
// because the settings behind it were org-wide -- one person choosing for
// forty. Now the settings are your own, so there is nothing to gate: the only
// rows you can read or write are yours (enforced by RLS on
// notification_preferences, not by this page).
//
// The admin kill switch renders inside for admins only, but that is a section
// of the page, not a reason to hide the page.
export default async function NotificationSettingsPage() {
  const supabase = createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: person } = await supabase
    .from('people')
    .select('role')
    .eq('auth_user_id', user.id)
    .maybeSingle();

  // Always returns all three categories, whether or not a row exists -- absent
  // row means defaults, and the UI should never have to know that.
  const { data: prefs, error } = await supabase.rpc('get_my_notification_preferences');
  if (error) {
    console.error('[notification-settings] get_my_notification_preferences failed:', error);
  }

  const isAdmin = person?.role === 'admin';
  const { data: killSwitch } = isAdmin ? await supabase.rpc('get_kill_switch') : { data: null };

  return (
    <div className="px-6 py-8 sm:px-8 sm:py-10">
      <div className="mx-auto" style={{ maxWidth: 760 }}>
        <header className="mb-8">
          <h1 className="page-title">Notifications</h1>
          <p className="page-subtitle" style={{ maxWidth: '58ch', lineHeight: 1.6, color: '#6b7280' }}>
            Choose what you get pinged about, and how much notice you want. These settings are
            yours alone — nobody else sees or changes them.
          </p>
        </header>

        <NotificationPreferences
          initialPrefs={(prefs as PreferenceRow[] | null) ?? []}
          isAdmin={isAdmin}
          initialKillSwitch={(killSwitch as KillSwitchRow[] | null) ?? []}
        />
      </div>
    </div>
  );
}
