import Image from 'next/image';
import Link from 'next/link';

export default function AccessDeniedPage() {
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
              Access Denied
            </p>
          </div>
        </div>

        <div style={{ width: '100%', height: 1, backgroundColor: '#e5e7eb' }} />

        <p style={{ fontSize: 14, color: '#6b7280', textAlign: 'center', margin: 0, lineHeight: 1.6 }}>
          Your account hasn&apos;t been added to the system yet, or your access has been revoked.
          Please contact an administrator to request access.
        </p>

        <Link
          href="/login"
          style={{
            fontSize: 13,
            color: '#6b7280',
            textDecoration: 'none',
          }}
        >
          ← Back to sign in
        </Link>
      </div>
    </div>
  );
}
