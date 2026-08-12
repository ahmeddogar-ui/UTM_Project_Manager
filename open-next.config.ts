import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// OpenNext adapter for Cloudflare Workers. Defaults are fine: the app has no
// incremental cache to wire up (all marketing routes are force-dynamic; host
// pages are static or dynamic-SSR), and it uses Neon + Supabase over fetch
// rather than any Cloudflare binding.
export default defineCloudflareConfig({});
