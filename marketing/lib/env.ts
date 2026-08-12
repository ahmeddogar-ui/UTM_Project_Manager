// Env access for the marketing module.
//
// EmPortal originally inlined literal credential fallbacks in source because
// @cloudflare/next-on-pages does not reliably populate process.env from
// wrangler.toml [vars] at module-eval time. We no longer deploy to Cloudflare
// Pages, so that workaround is both unnecessary and a live secret leak — the
// fallbacks shipped in the client-facing bundle.
//
// Reads are lazy (call-time, not module-eval) so that `next build` can import
// these modules without a fully-populated environment.
export function requireEnv(name: string): string {
  // wrangler.toml [vars] used to wrap values in literal quotes; strip them so a
  // copy-pasted value does not silently produce an unusable credential.
  const raw = process.env[name]?.replace(/"/g, '').trim();
  if (!raw) {
    throw new Error(
      `[marketing] Required environment variable ${name} is not set. ` +
        `See marketing/ORIGIN-NOTES.md for the full list.`
    );
  }
  return raw;
}
