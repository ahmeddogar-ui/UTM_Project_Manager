'use client';

import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { useMarketingUser } from '@marketing/components/providers/MarketingUserProvider';

interface SocketContextType {
  socket: any | null;
  isConnected: boolean;
  onlineUsers: Set<string>;
}

const SocketContext = createContext<SocketContextType>({
  socket: null,
  isConnected: false,
  onlineUsers: new Set(),
});

export function useSocket() {
  return useContext(SocketContext);
}

export default function SocketProvider({ children }: { children: ReactNode }) {
  const user = useMarketingUser();
  const [socket, setSocket] = useState<any | null>(null);
  const [isConnected, setIsConnected] = useState(false);
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!user?.id) return;

    let pusher: any;
    let cancelled = false;

    // Dynamic import to avoid `window is not defined` on edge runtime.
    // pusher-js accesses `window` at module-load time, so it must only
    // be imported in the browser (inside useEffect).
    import('pusher-js')
      .then((PusherModule) => {
        const Pusher = PusherModule.default;
        const pusherKey = process.env.NEXT_PUBLIC_PUSHER_KEY || 'app-key';
        const pusherCluster = process.env.NEXT_PUBLIC_PUSHER_CLUSTER || 'us2';

        pusher = new Pusher(pusherKey, {
          cluster: pusherCluster,
          // Every channel is `private-*` now, so subscriptions must be signed by
          // this endpoint. It runs canAccessChat/identity checks before signing,
          // which is what closes the old "anyone with the public key can listen"
          // hole. Same-origin, so the Supabase session cookie rides along.
          authEndpoint: '/api/marketing/pusher/auth',
        });

        // The effect may have been cleaned up (user switched / unmounted) while
        // the dynamic import was still resolving — tear down immediately so we
        // don't leak a live connection.
        if (cancelled) {
          pusher.disconnect();
          return;
        }

        pusher.connection.bind('connected', () => setIsConnected(true));
        pusher.connection.bind('disconnected', () => setIsConnected(false));

        setSocket(pusher);
      })
      .catch((error) => console.error('Failed to load pusher-js:', error));

    return () => {
      cancelled = true;
      if (pusher) pusher.disconnect();
    };
  }, [user?.id]);

  // REMOVED: the web-push subscription re-claim.
  //
  // Upstream this POSTed the device's subscription to EmPortal's own
  // /api/push/subscribe so that signing into a different account on a shared
  // device would not leave the previous account receiving its notifications.
  // That is a genuinely good idea and the host app's PushSubscribeButton should
  // adopt it.
  //
  // But on this origin /api/push/subscribe is the *host's* route, backed by the
  // host's Supabase-keyed push_subscriptions table. Re-claiming from here would
  // rewrite PM-tool subscriptions from a marketing page. /marketing has no
  // OS-level push until push is unified — see marketing/_deferred/README.md.

  return (
    <SocketContext.Provider value={{ socket, isConnected, onlineUsers }}>
      {children}
    </SocketContext.Provider>
  );
}
