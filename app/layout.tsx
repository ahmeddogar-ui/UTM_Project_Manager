import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import { ServiceWorkerRegister } from '@/components/shared/ServiceWorkerRegister';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'UTMSU Project Management',
  description: 'Internal project management tool for UTMSU events team',
  manifest: '/manifest.json',
};

// AppProvider used to be mounted here. It is a large client-side Supabase store,
// and at the root it ran on /login, /access-denied and every API-adjacent route
// that never reads it. It now lives in app/(app)/layout.tsx, alongside the only
// pages that consume useApp() — which also keeps it out of /marketing, where a
// second browser Supabase client would otherwise be instantiated.
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <ServiceWorkerRegister />
        {children}
      </body>
    </html>
  );
}
