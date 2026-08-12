import PusherServer from 'pusher-http-edge';

// Prevent multiple instances in dev mode
const globalForPusher = global as unknown as { pusher: PusherServer };

export const pusherServer =
  globalForPusher.pusher ||
  new PusherServer({
    appId: process.env.PUSHER_APP_ID || 'dummy_app_id',
    key: process.env.NEXT_PUBLIC_PUSHER_KEY || 'dummy_key',
    secret: process.env.PUSHER_SECRET || 'dummy_secret',
    cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER || 'us2',
    useTLS: true,
  });

if (process.env.NODE_ENV !== 'production') globalForPusher.pusher = pusherServer;
