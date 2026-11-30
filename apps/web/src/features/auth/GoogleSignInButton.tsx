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
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        className="w-[18px] h-[18px] flex-none"
      >
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.89c2.28-2.1 3.53-5.2 3.53-8.88Z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.89-3.01c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.27v3.11A12 12 0 0 0 12 24Z"
        />
        <path
          fill="#FBBC05"
          d="M5.28 14.27A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.27V6.62H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.38l4.01-3.11Z"
        />
        <path
          fill="#EA4335"
          d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.62l4.01 3.11c.95-2.85 3.6-4.96 6.72-4.96Z"
        />
      </svg>
      <span>{submitting ? 'Connecting to Google…' : label}</span>
    </Button>
  );
}
