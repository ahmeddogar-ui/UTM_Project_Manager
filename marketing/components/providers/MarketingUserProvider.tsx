'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { SessionUser } from '@marketing/types';

// Replaces NextAuth's <SessionProvider> + useSession(). Identity is now the PM
// tool's Supabase session, resolved once on the server in app/marketing/layout.tsx
// (getMarketingUser) and handed down here, so client components read the current
// marketing user without a second auth system or a client-side round-trip.
const MarketingUserContext = createContext<SessionUser | null>(null);

export function MarketingUserProvider({
  user,
  children,
}: {
  user: SessionUser | null;
  children: ReactNode;
}) {
  return <MarketingUserContext.Provider value={user}>{children}</MarketingUserContext.Provider>;
}

// The current marketing user, or null if not signed in. Mirrors the old
// `session?.user as any` shape (id, role, name, email, image, isActive) but typed.
export function useMarketingUser(): SessionUser | null {
  return useContext(MarketingUserContext);
}
