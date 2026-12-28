'use client';

import { createClient } from '@/lib/supabase/client';
import Image from 'next/image';
import { useState } from 'react';

// Shown in place of the Google sign-in card when NEXT_PUBLIC_DEMO_MODE=true.
// The accounts are created by supabase/seed.sql and locked against changes by
// 20261228000001_demo_account_lock.sql, so every visitor finds them intact.
const DEMO_PASSWORD = 'demo-password';
const DEMO_ADMIN_EMAIL = 'admin.demo@example.org';

const DEMO_ACCOUNTS = [
  { role: 'Editor', email: 'editor.demo@example.org', does: 'Creates and runs events, projects and groups.' },
  { role: 'Associate', email: 'associate.demo@example.org', does: 'Edits everything, but can’t delete.' },
  { role: 'Volunteer', email: 'volunteer.demo@example.org', does: 'Sees only the work they’re assigned to.' },
];

const FEATURES = [
  { icon: '/demo/google.svg', title: 'Sign in with Google', description: 'Members use the Google account they already have. No new password.' },
  { icon: '/demo/googlecalendar.svg', title: 'Your work in Google Calendar', description: 'One click adds everything assigned to you to Google Calendar, and it stays in sync.' },
  { icon: '/demo/googledrive.svg', title: 'Files from Google Drive', description: 'Attach Docs, Sheets and Slides to an event with the Drive picker.' },
];

/** Signs straight in as a demo account, so a visitor sees the app in one click. */
function ExploreAsButton({ email, label, primary }: { email: string; label: string; primary?: boolean }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const explore = async () => {
    setPending(true);
    setError(null);
    const { error } = await createClient().auth.signInWithPassword({ email, password: DEMO_PASSWORD });
    if (error) {
      setError('The demo couldn’t sign you in. Please try again.');
      setPending(false);
      return;
    }
    // A full load, so the middleware sees the new session cookies.
    window.location.assign('/');
  };

  return (
    <span className="inline-flex flex-col items-center gap-1">
      <button
        onClick={explore}
        disabled={pending}
        className={
          primary
            ? 'rounded-lg bg-gray-900 px-6 py-3 text-base font-medium text-white hover:bg-gray-800 disabled:opacity-60'
            : 'rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-60'
        }
      >
        {pending ? 'Opening the demo…' : label}
      </button>
      {error && (
        <span role="alert" className="text-sm text-red-600">
          {error}
        </span>
      )}
    </span>
  );
}

export function DemoLanding() {
  return (
    <div className="min-h-screen bg-white">
      <header className="mx-auto flex w-full max-w-5xl items-center gap-3 px-6 py-5">
        <Image src="/UTM_Students'_Union_logo.png" alt="UTMSU logo" width={40} height={40} />
        <span className="font-semibold text-gray-900">Project Management</span>
      </header>

      <main className="mx-auto w-full max-w-5xl px-6">
        <section className="py-14 text-center sm:py-20">
          <p className="mb-4 text-sm font-medium uppercase tracking-wide text-gray-500">
            Project management for a students’ union
          </p>
          <h1 className="mx-auto max-w-3xl text-4xl font-semibold text-gray-900 sm:text-5xl">
            Events, projects and tasks in one place, connected to Google
          </h1>
          <p className="mx-auto mt-5 max-w-xl text-lg text-gray-500">
            Who owns what, what’s due next, and the files and calendar that go with it.
          </p>
          <div className="mt-8 flex justify-center">
            <ExploreAsButton email={DEMO_ADMIN_EMAIL} label="Explore the live demo" primary />
          </div>
          <p className="mt-3 text-sm text-gray-500">
            No sign-up needed. You’ll be signed in as the admin of a workspace with invented data.
          </p>
        </section>

        <img
          src="/demo/event-detail.png"
          alt="An event page with its owners, Google Drive files and tasks"
          width={1440}
          height={1068}
          className="mx-auto mb-16 w-full rounded-2xl border border-gray-200 shadow-lg"
        />

        <section className="mb-16 grid gap-8 sm:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title}>
              <img src={f.icon} alt="" width={28} height={28} className="mb-3" />
              <h2 className="font-semibold text-gray-900">{f.title}</h2>
              <p className="mt-2 text-sm text-gray-500">{f.description}</p>
            </div>
          ))}
        </section>

        <section className="mb-20 rounded-2xl border border-gray-200 p-8 text-center">
          <h2 className="text-lg font-semibold text-gray-900">Or explore as another role</h2>
          <p className="mt-1 text-sm text-gray-500">Each role sees and can change different things.</p>
          <div className="mt-6 grid gap-6 sm:grid-cols-3">
            {DEMO_ACCOUNTS.map((a) => (
              <div key={a.email} className="flex flex-col items-center gap-2">
                <ExploreAsButton email={a.email} label={`Explore as ${a.role}`} />
                <p className="text-sm text-gray-500">{a.does}</p>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
