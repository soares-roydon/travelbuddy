'use client';

import type { AuthResult } from '@travelbuddy/contracts';
import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { normalizeApiError } from './errors';

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: { isNotDisplayed?: () => boolean; isSkippedMoment?: () => boolean }) => void) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

export interface GoogleSignInButtonProps {
  label: string;
  disabled?: boolean;
  onSuccess: (auth: AuthResult) => void;
  onError: (message: string) => void;
}

let gisScriptPromise: Promise<void> | null = null;

function loadGoogleGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window unavailable'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gisScriptPromise) {
    return gisScriptPromise;
  }

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Failed to load Google Sign-In'));
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

/**
 * Google Identity Services ID token sign-in button (.btn.gbtn + .gl).
 */
export function GoogleSignInButton({
  label,
  disabled = false,
  onSuccess,
  onError,
}: GoogleSignInButtonProps) {
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleClick = async () => {
    if (disabled || submitting) return;

    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    const preloadedGis = typeof window !== 'undefined' ? window.google?.accounts?.id : undefined;

    if (!preloadedGis && !clientId) {
      onError('Google sign-in is not configured in this environment.');
      return;
    }

    setSubmitting(true);
    try {
      if (!preloadedGis) {
        await loadGoogleGisScript();
      }

      const gis = window.google?.accounts?.id;
      if (!gis) {
        throw new Error('Google Sign-In unavailable');
      }

      gis.initialize({
        client_id: clientId ?? 'google-client-id',
        callback: (response) => {
          void (async () => {
            if (!response?.credential) {
              if (mountedRef.current) {
                setSubmitting(false);
                onError('Google sign-in was cancelled or did not return a credential.');
              }
              return;
            }
            try {
              const auth = await api.auth.google(response.credential);
              if (mountedRef.current) {
                setSubmitting(false);
                onSuccess(auth);
              }
            } catch (err) {
              if (mountedRef.current) {
                setSubmitting(false);
                onError(normalizeApiError(err, 'google').message);
              }
            }
          })();
        },
      });

      gis.prompt((notification) => {
        if (
          mountedRef.current &&
          (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.())
        ) {
          setSubmitting(false);
          onError('Google sign-in popup was dismissed or blocked by the browser.');
        }
      });
    } catch {
      if (mountedRef.current) {
        setSubmitting(false);
        onError('Could not start Google sign-in. Please check your connection or use email.');
      }
    }
  };

  return (
    <Button
      variant="google"
      disabled={disabled}
      loading={submitting}
      onClick={() => void handleClick()}
    >
      <span
        aria-hidden="true"
        className="w-[22px] h-[22px] rounded-full grid place-items-center font-bold text-[13px] text-white"
        style={{
          background:
            'conic-gradient(#EA4335 0 25%, #FBBC05 0 50%, #34A853 0 75%, #4285F4 0)',
        }}
      >
        G
      </span>
      <span>{submitting ? 'Connecting to Google…' : label}</span>
    </Button>
  );
}
