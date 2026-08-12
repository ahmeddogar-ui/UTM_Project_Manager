'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

declare global {
  interface Window {
    gapi: any;
    google: any;
  }
}

interface PickedDoc {
  id: string;
  name: string;
  mimeType: string;
  iconUrl: string;
  url: string;
}

const GAPI_SCRIPT_SRC = 'https://apis.google.com/js/api.js';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

let gapiLoadPromise: Promise<void> | null = null;
let gisLoadPromise: Promise<void> | null = null;

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.body.appendChild(script);
  });
}

function ensurePickerApiLoaded(): Promise<void> {
  if (!gapiLoadPromise) {
    gapiLoadPromise = loadScript(GAPI_SCRIPT_SRC).then(
      () => new Promise<void>((resolve) => window.gapi.load('picker', resolve))
    );
  }
  return gapiLoadPromise;
}

function ensureGisLoaded(): Promise<void> {
  if (!gisLoadPromise) {
    gisLoadPromise = loadScript(GIS_SCRIPT_SRC);
  }
  return gisLoadPromise;
}

interface DrivePickerButtonProps {
  entityType: 'big_event' | 'small_event' | 'project' | 'subproject';
  entityId: string;
  onSuccess: () => void;
}

export function DrivePickerButton({ entityType, entityId, onSuccess }: DrivePickerButtonProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tokenClientRef = useRef<any>(null);

  useEffect(() => {
    void ensurePickerApiLoaded();
    void ensureGisLoaded();
  }, []);

  const linkFile = useCallback(async (doc: PickedDoc, accessToken: string) => {
    setLoading(true);
    setError(null);
    try {
      const permissionRes = await fetch(
        `https://www.googleapis.com/drive/v3/files/${doc.id}/permissions?supportsAllDrives=true`,
        {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ role: 'reader', type: 'anyone' }),
        }
      );
      if (permissionRes.status !== 200) {
        const payload = await permissionRes.json().catch(() => ({}));
        throw new Error(payload.error?.message || `Failed to share file (${permissionRes.status}).`);
      }

      const res = await fetch('/api/resources/link-drive', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entity_type: entityType,
          entity_id: entityId,
          file_id: doc.id,
          file_name: doc.name,
          mime_type: doc.mimeType,
          icon_url: doc.iconUrl,
          web_view_link: doc.url,
        }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => ({}));
        throw new Error(payload.error || `Failed to link file (${res.status}).`);
      }
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to link file.');
    } finally {
      setLoading(false);
    }
  }, [entityType, entityId, onSuccess]);

  const openPicker = useCallback((accessToken: string) => {
    const picker = new window.google.picker.PickerBuilder()
      .addView(window.google.picker.ViewId.DOCS)
      .setOAuthToken(accessToken)
      .setDeveloperKey(process.env.NEXT_PUBLIC_GOOGLE_API_KEY)
      .setAppId(process.env.NEXT_PUBLIC_GOOGLE_APP_ID)
      .setCallback((data: { action: string; docs?: PickedDoc[] }) => {
        if (data.action === window.google.picker.Action.PICKED && data.docs?.[0]) {
          void linkFile(data.docs[0], accessToken);
        }
      })
      .build();
    picker.setVisible(true);
  }, [linkFile]);

  const handleClick = useCallback(async () => {
    setError(null);
    setLoading(true);
    try {
      await Promise.all([ensurePickerApiLoaded(), ensureGisLoaded()]);

      if (!tokenClientRef.current) {
        tokenClientRef.current = window.google.accounts.oauth2.initTokenClient({
          client_id: process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
          scope: 'https://www.googleapis.com/auth/drive.file',
          callback: (tokenResponse: { access_token?: string; error?: string }) => {
            setLoading(false);
            if (tokenResponse.error || !tokenResponse.access_token) {
              setError('Google sign-in was cancelled or failed.');
              return;
            }
            openPicker(tokenResponse.access_token);
          },
          // Fires when the Google popup is closed or fails to open. Without this
          // the `callback` above never runs on a cancel, so the button's spinner
          // would hang forever. Closing the popup is a deliberate cancel, so just
          // revert to normal without a scary error; surface anything else.
          error_callback: (err: { type?: string }) => {
            setLoading(false);
            if (err?.type && err.type !== 'popup_closed') {
              setError('Google sign-in could not be completed.');
            }
          },
        });
      }

      tokenClientRef.current.requestAccessToken();
    } catch (err) {
      setLoading(false);
      setError(err instanceof Error ? err.message : 'Failed to load Google Picker.');
    }
  }, [openPicker]);

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={handleClick}
        disabled={loading}
        style={{ fontSize: 12, color: '#3b82f6' }}
        className="hover:underline disabled:opacity-50 flex items-center gap-1"
      >
        {loading && <Loader2 className="w-3 h-3 animate-spin" />}
        Link from Drive
      </button>
      {error && <span style={{ fontSize: 11, color: '#dc2626' }}>{error}</span>}
    </div>
  );
}
