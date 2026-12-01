'use client';

import type { AuthResult } from '@travelbuddy/contracts';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { normalizeApiError } from './errors';

interface GooglePromptNotification {
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
  isDismissedMoment?: () => boolean;
  getNotDisplayedReason?: () => string;
  getSkippedReason?: () => string;
  getDismissedReason?: () => string;
}

interface GoogleRenderButtonOptions {
  type?: 'standard' | 'icon';
  theme?: 'outline' | 'filled_blue' | 'filled_black';
  size?: 'large' | 'medium' | 'small';
  text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
  shape?: 'rectangular' | 'pill' | 'circle' | 'square';
  logo_alignment?: 'left' | 'center';
  width?: number;
}

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    ux_mode?: 'popup' | 'redirect';
    itp_support?: boolean;
    use_fedcm_for_button?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: GooglePromptNotification) => void) => void;
  renderButton?: (parent: HTMLElement, options: GoogleRenderButtonOptions) => void;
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

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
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
      `script[src="${GIS_SCRIPT_SRC}"]`,
    );
    if (existing) {
      if (existing.dataset.gisLoaded === 'true') {
        gisScriptPromise = null;
        if (window.google?.accounts?.id) {
          resolve();
        } else {
          reject(new Error('Google Sign-In unavailable'));
        }
        return;
      }
      if (existing.dataset.gisError === 'true') {
        existing.remove();
      } else {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener(
          'error',
          () => {
            gisScriptPromise = null;
            reject(new Error('Failed to load Google Sign-In'));
          },
          { once: true },
        );
        return;
      }
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      script.dataset.gisLoaded = 'true';
      resolve();
    };
    script.onerror = () => {
      script.dataset.gisError = 'true';
      script.remove();
      gisScriptPromise = null;
      reject(new Error('Failed to load Google Sign-In'));
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

function getPromptFailureMessage(notification: GooglePromptNotification): string {
  const reason =
    notification.getNotDisplayedReason?.() ??
    notification.getSkippedReason?.() ??
    '';

  switch (reason) {
    case 'unregistered_origin':
      return 'Google sign-in is not authorized for this origin. Check Authorized JavaScript origins in Google Cloud Console.';
    case 'invalid_client':
    case 'missing_client_id':
      return 'Google sign-in client configuration is invalid or missing.';
    case 'browser_not_supported':
      return 'Google sign-in is not supported in this browser. Please use email instead.';
    case 'opt_out_or_no_session':
    case 'suppressed_by_user':
      return 'Google One Tap is unavailable or suppressed in this browser. Please allow third-party sign-in or use email.';
    case 'user_cancel':
    case 'tap_outside':
      return 'Google sign-in was cancelled.';
    default:
      return 'Google sign-in popup was dismissed or blocked by the browser.';
  }
}

function clampButtonWidth(containerWidth: number): number {
  return Math.min(400, Math.max(200, Math.floor(containerWidth || 368)));
}

/**
 * Google Identity Services ID token sign-in button (.btn.gbtn + .gl).
 * Renders the app's styled Button visually while overlaying GIS `renderButton` so clicks open
 * the interactive Google Sign-In popup instead of relying on passive One Tap (`prompt()`).
 */
export function GoogleSignInButton({
  label,
  disabled = false,
  onSuccess,
  onError,
}: GoogleSignInButtonProps) {
  const [submitting, setSubmitting] = useState(false);
  const [gisButtonReady, setGisButtonReady] = useState(false);

  const mountedRef = useRef(true);
  const gisContainerRef = useRef<HTMLDivElement | null>(null);
  const lastWidthRef = useRef<number>(0);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);

  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleCredentialResponse = useCallback(async (response: { credential?: string }) => {
    if (!response?.credential) {
      if (mountedRef.current) {
        setSubmitting(false);
        onErrorRef.current('Google sign-in was cancelled or did not return a credential.');
      }
      return;
    }

    if (mountedRef.current) {
      setSubmitting(true);
    }

    try {
      const auth = await api.auth.google(response.credential);
      if (mountedRef.current) {
        setSubmitting(false);
        onSuccessRef.current(auth);
      }
    } catch (err) {
      if (mountedRef.current) {
        setSubmitting(false);
        onErrorRef.current(normalizeApiError(err, 'google').message);
      }
    }
  }, []);

  const renderOfficialButton = useCallback(
    (gis: GoogleAccountsId, container: HTMLDivElement): boolean => {
      if (typeof gis.renderButton !== 'function') {
        return false;
      }
      const width = clampButtonWidth(container.clientWidth);
      lastWidthRef.current = width;
      container.innerHTML = '';
      gis.renderButton(container, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: label.toLowerCase().includes('sign up') ? 'signup_with' : 'continue_with',
        shape: 'rectangular',
        logo_alignment: 'center',
        width,
      });
      return true;
    },
    [label],
  );

  useEffect(() => {
    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim();
    if (!clientId) {
      setGisButtonReady(false);
      return;
    }

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    const initGisButton = async () => {
      try {
        if (!window.google?.accounts?.id) {
          await loadGoogleGisScript();
        }
        if (cancelled || !mountedRef.current) return;

        const gis = window.google?.accounts?.id;
        const container = gisContainerRef.current;
        if (!gis || !container) return;

        gis.initialize({
          client_id: clientId,
          callback: (response) => {
            void handleCredentialResponse(response);
          },
          ux_mode: 'popup',
          itp_support: true,
        });

        const rendered = renderOfficialButton(gis, container);
        if (rendered && mountedRef.current) {
          setGisButtonReady(true);
          if (typeof ResizeObserver === 'function') {
            resizeObserver = new ResizeObserver((entries) => {
              const nextWidth = clampButtonWidth(entries[0]?.contentRect.width ?? container.clientWidth);
              if (Math.abs(nextWidth - lastWidthRef.current) > 2) {
                renderOfficialButton(gis, container);
              }
            });
            resizeObserver.observe(container);
          }
        }
      } catch {
        if (!cancelled && mountedRef.current) {
          setGisButtonReady(false);
        }
      }
    };

    void initGisButton();

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
    };
  }, [handleCredentialResponse, renderOfficialButton]);

  const handleFallbackClick = async () => {
    if (disabled || submitting) return;

    const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim();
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
        client_id: clientId || 'google-client-id',
        callback: (response) => {
          void handleCredentialResponse(response);
        },
        ux_mode: 'popup',
        itp_support: true,
      });

      const container = gisContainerRef.current;
      if (clientId && container && renderOfficialButton(gis, container)) {
        setGisButtonReady(true);
        setSubmitting(false);
        return;
      }

      gis.prompt((notification) => {
        if (
          mountedRef.current &&
          (notification?.isNotDisplayed?.() || notification?.isSkippedMoment?.())
        ) {
          setSubmitting(false);
          onError(getPromptFailureMessage(notification));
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
    <div className="group relative w-full">
      <Button
        variant="google"
        disabled={disabled}
        loading={submitting}
        className={
          gisButtonReady && !disabled && !submitting
            ? 'group-hover:bg-[var(--bg2)]'
            : ''
        }
        onClick={() => void handleFallbackClick()}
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
      <div
        ref={gisContainerRef}
        aria-hidden="true"
        className={
          gisButtonReady && !disabled && !submitting
            ? 'absolute inset-0 flex items-center justify-center overflow-hidden rounded-[8px] opacity-[0.001] cursor-pointer'
            : 'absolute inset-0 overflow-hidden rounded-[8px] opacity-0 pointer-events-none'
        }
      />
    </div>
  );
}
