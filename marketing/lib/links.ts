// EmPortal was deployed at the root of its own domain. Inside the PM tool it is
// mounted at /marketing, and its API at /api/marketing. Everything written from
// here on uses those prefixes.
//
// The complication is that two root-absolute paths are *persisted in database
// rows*, written before the port:
//
//   Notification.linkUrl                   ->  /requests/<id>
//   Attachment.path, ChatMessage.filePath  ->  /api/files/<name>
//
// Backfilling those rows is a database write, and is deferred to actual cutover
// (see marketing/_deferred/README.md). Until then the helpers below normalize at
// read time, so old rows and new rows both resolve. They are idempotent: a value
// already carrying the new prefix is returned untouched, which is what keeps them
// safe to leave in place after the backfill eventually runs.

export const MARKETING_BASE = '/marketing';
export const MARKETING_API = '/api/marketing';

const LEGACY_FILE_PREFIX = '/api/' + 'files/';

/** Legacy `/requests/abc` becomes `/marketing/requests/abc`. Idempotent. */
export function marketingLink(linkUrl: string): string {
  if (!linkUrl.startsWith('/')) return linkUrl;
  if (linkUrl === MARKETING_BASE || linkUrl.startsWith(MARKETING_BASE + '/')) return linkUrl;
  return MARKETING_BASE + linkUrl;
}

/**
 * Legacy `/api/files/abc` becomes `/api/marketing/files/abc`. Idempotent.
 * Tolerates null/undefined (the DB columns it reads — ChatMessage.filePath,
 * Attachment.path — are nullable) and returns '' so callers can use it inline.
 */
export function marketingFileUrl(filePath: string | null | undefined): string {
  if (!filePath) return '';
  if (filePath.startsWith(MARKETING_API + '/')) return filePath;
  if (filePath.startsWith(LEGACY_FILE_PREFIX)) {
    return MARKETING_API + '/files/' + filePath.slice(LEGACY_FILE_PREFIX.length);
  }
  return filePath;
}
