import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';
import { CalendarSubscribe } from '@/components/shared/CalendarSubscribe';

// Every member gets a feed -- no role gate. get_or_create_calendar_token()
// mints the token on first visit and returns the same one on every visit
// after, so landing on this page repeatedly never invalidates a calendar the
// person has already subscribed to.
export default async function CalendarPage() {
  const supabase = createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: token, error } = await supabase.rpc('get_or_create_calendar_token');

  if (error) {
    console.error('[calendar page] get_or_create_calendar_token failed:', error);
  }

  // last_fetched_at is the only evidence we have that a calendar client is
  // actually polling this feed -- see 20260712000005. No RPC needed:
  // calendar_feeds' RLS select policy already restricts the caller to their
  // own row.
  const { data: feed } = await supabase
    .from('calendar_feeds')
    .select('last_fetched_at')
    .maybeSingle();

  return (
    <div className="px-6 py-8 sm:px-8 sm:py-10">
      <div className="mx-auto" style={{ maxWidth: 720 }}>
        <header className="mb-8">
          <h1 className="page-title">Calendar</h1>
          <p
            className="page-subtitle"
            style={{ maxWidth: '58ch', lineHeight: 1.6, color: '#6b7280' }}
          >
            Subscribe to a private feed of everything assigned to you, and see it next to the rest of
            your life.
          </p>
        </header>

        <CalendarSubscribe
          token={typeof token === 'string' ? token : null}
          lastFetchedAt={(feed?.last_fetched_at as string | null) ?? null}
        />
      </div>
    </div>
  );
}
