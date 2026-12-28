'use client';

import { createClient } from '@/lib/supabase/client';
import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { DemoLanding } from '@/components/DemoLanding';

/** What the ?error= values from /auth/callback mean, in words. */
const ERROR_MESSAGES: Record<string, string> = {
  missing_code: 'Google didn’t complete the sign-in. Please try again.',
  auth_failed: 'We couldn’t verify that sign-in. Please try again.',
  link_failed: 'Your account exists but couldn’t be linked. Contact an admin.',
  access_denied: 'You cancelled the Google sign-in.',
  disallowed_useragent:
    'Google blocks sign-in inside this app’s browser. Open the link in Safari or Chrome.',
};

function LoginForm() {
  const error = useSearchParams().get('error');

  const handleGoogleSignIn = async () => {
    const supabase = createClient();
    await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        // Without this, Google silently reuses whichever account it prefers.
        // Several people here have a personal address signed in alongside their
        // utmsu.ca one, and no way to switch: the button appears to sign them
        // in as the wrong person, or to do nothing at all.
        queryParams: { prompt: 'select_account' },
      },
    });
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#f3f4f6',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          backgroundColor: '#ffffff',
          border: '1px solid #e5e7eb',
          borderRadius: 8,
          padding: '32px 40px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 24,
          width: '100%',
          maxWidth: 360,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <Image
            src="/UTM_Students'_Union_logo.png"
            alt="UTMSU logo"
            width={56}
            height={56}
            style={{ objectFit: 'contain' }}
          />
          <div style={{ textAlign: 'center' }}>
            <p
              style={{
                fontSize: 20,
                fontWeight: 600,
                color: '#111827',
                letterSpacing: '-0.02em',
                margin: 0,
              }}
            >
              UTMSU Project Management
            </p>
            <p style={{ fontSize: 13, color: '#9ca3af', margin: '4px 0 0' }}>
              Sign in to continue
            </p>
          </div>
        </div>

        <div style={{ width: '100%', height: 1, backgroundColor: '#e5e7eb' }} />

        <button
          onClick={handleGoogleSignIn}
          className="btn-primary"
          style={{
            width: '100%',
            padding: '8px 16px',
            fontSize: 14,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
            <path
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              fill="#4285F4"
            />
            <path
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              fill="#34A853"
            />
            <path
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
              fill="#FBBC05"
            />
            <path
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
              fill="#EA4335"
            />
          </svg>
          Sign in with Google
        </button>

        {/* The callback redirects here with ?error=… when something goes wrong.
            Without this the page looked identical whether the person had never
            clicked, or had just been refused — which is what makes "I clicked
            sign in and nothing happened" impossible to act on. */}
        {error && (
          <p
            role="alert"
            style={{ fontSize: 12, color: '#b91c1c', textAlign: 'center', margin: 0 }}
          >
            {ERROR_MESSAGES[error] ?? 'Sign-in failed. Please try again.'}
          </p>
        )}
      </div>
    </div>
  );
}

// useSearchParams needs a Suspense boundary to keep this page statically
// renderable; without it the whole route opts into dynamic rendering.
export default function LoginPage() {
  // The public demo replaces the Google button with one-click demo accounts.
  if (process.env.NEXT_PUBLIC_DEMO_MODE === 'true') return <DemoLanding />;
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
