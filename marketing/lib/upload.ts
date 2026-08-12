import { AwsClient } from 'aws4fetch';
import { v4 as uuidv4 } from 'uuid';

// Cloudflare R2 access via aws4fetch (a ~5KB SigV4 signer) instead of the ~8.6MB
// @aws-sdk/client-s3. Same S3-compatible R2 API, a fraction of the worker weight.
// The client is built lazily so a config issue can't crash the worker at
// cold-start eval.
let _client: AwsClient | undefined;
function getClient(): AwsClient {
  if (!_client) {
    _client = new AwsClient({
      accessKeyId: process.env.R2_ACCESS_KEY_ID || 'dummy',
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || 'dummy',
      region: 'auto',
      service: 's3',
    });
  }
  return _client;
}

function endpoint(): string {
  return (process.env.R2_ENDPOINT_URL || 'https://dummy.r2.cloudflarestorage.com').replace(/\/$/, '');
}

export const BUCKET_NAME = process.env.R2_BUCKET_NAME || 'emportal-uploads';

function objectUrl(key: string): string {
  return `${endpoint()}/${BUCKET_NAME}/${encodeURIComponent(key)}`;
}

const ALLOWED_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/svg+xml',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/zip',
  'application/x-zip-compressed',
  'text/plain',
  'text/csv',
];

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

export function isAllowedFileType(mimeType: string): boolean {
  return ALLOWED_TYPES.includes(mimeType);
}

export function isFileSizeValid(size: number): boolean {
  return size <= MAX_FILE_SIZE;
}

export async function saveFile(
  file: File
): Promise<{ filename: string; path: string; size: number; mimeType: string }> {
  let ext = '';
  const lastDot = file.name.lastIndexOf('.');
  if (lastDot !== -1) {
    ext = file.name.substring(lastDot);
  }

  const filename = `${uuidv4()}${ext}`;
  const body = await file.arrayBuffer();

  const res = await getClient().fetch(objectUrl(filename), {
    method: 'PUT',
    body,
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
  });

  if (!res.ok) {
    console.error('R2 upload error:', res.status, await res.text().catch(() => ''));
    throw new Error('Failed to upload file');
  }

  return {
    filename,
    path: `/api/marketing/files/${filename}`,
    size: file.size,
    mimeType: file.type,
  };
}

// Presigned GET URL for downloading an object, valid for `expiresIn` seconds.
export async function getPresignedUrl(key: string, expiresIn = 3600): Promise<string> {
  const url = new URL(objectUrl(key));
  url.searchParams.set('X-Amz-Expires', String(expiresIn));
  const signed = await getClient().sign(url.toString(), {
    method: 'GET',
    aws: { signQuery: true },
  });
  return signed.url;
}

export function getFilePreviewType(mimeType: string): 'image' | 'pdf' | 'document' | 'other' {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType === 'application/pdf') return 'pdf';
  if (
    mimeType.includes('word') ||
    mimeType.includes('excel') ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('powerpoint') ||
    mimeType.includes('presentation')
  )
    return 'document';
  return 'other';
}
