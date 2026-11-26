'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface TransientPosition {
  lat: number;
  lng: number;
  accuracyM: number;
  /** UTC ISO-8601 timestamp */
  ts: string;
}

export type LocationSharingStatus =
  | 'idle'
  | 'watching'
  | 'paused'
  | 'denied'
  | 'unavailable';

export interface UseLiveLocationOptions {
  enabled: boolean;
  onValidFix?: (position: TransientPosition) => void;
}

export interface UseLiveLocationResult {
  position: TransientPosition | null;
  status: LocationSharingStatus;
  lowAccuracyWarning: boolean;
  stopSharing: () => void;
  startSharing: () => void;
}

const MAX_ACCEPTABLE_ACCURACY_M = 50;

/**
 * Manages transient device GPS fixes via `navigator.geolocation.watchPosition` (FR-062, FR-097, BR-019, NFR-032).
 * Coordinates live strictly in React hook state/refs — never written to Web Storage, URLs, or logs —
 * and are cleared immediately on Stop, disable, permission denial, or unmount.
 */
export function useLiveLocation({
  enabled,
  onValidFix,
}: UseLiveLocationOptions): UseLiveLocationResult {
  const [position, setPosition] = useState<TransientPosition | null>(null);
  const [status, setStatus] = useState<LocationSharingStatus>('idle');
  const [lowAccuracyWarning, setLowAccuracyWarning] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const userPausedRef = useRef(false);
  const onValidFixRef = useRef(onValidFix);
  onValidFixRef.current = onValidFix;

  const clearWatcher = useCallback(() => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      navigator.geolocation.clearWatch(watchIdRef.current);
    }
    watchIdRef.current = null;
  }, []);

  const clearTransientState = useCallback(() => {
    clearWatcher();
    setPosition(null);
    setLowAccuracyWarning(false);
  }, [clearWatcher]);

  const beginWatch = useCallback(() => {
    clearWatcher();

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setPosition(null);
      setStatus('unavailable');
      return;
    }

    setStatus('watching');
    setLowAccuracyWarning(false);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (geoPos) => {
        if (userPausedRef.current) return;
        const accuracyM = Number.isFinite(geoPos.coords.accuracy)
          ? Math.max(0, geoPos.coords.accuracy)
          : 9999;

        if (accuracyM > MAX_ACCEPTABLE_ACCURACY_M) {
          // API §5.2 & SPEC §3.5: skip fixes with accuracyM > 50
          setLowAccuracyWarning(true);
          return;
        }

        setLowAccuracyWarning(false);
        const fix: TransientPosition = {
          lat: geoPos.coords.latitude,
          lng: geoPos.coords.longitude,
          accuracyM,
          ts: new Date(geoPos.timestamp || Date.now()).toISOString(),
        };
        setPosition(fix);
        onValidFixRef.current?.(fix);
      },
      (err) => {
        clearWatcher();
        setPosition(null);
        setLowAccuracyWarning(false);
        if (err.code === 1) {
          setStatus('denied');
        } else {
          setStatus('unavailable');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 5000,
        timeout: 15000,
      },
    );
  }, [clearWatcher]);

  const stopSharing = useCallback(() => {
    userPausedRef.current = true;
    clearTransientState();
    setStatus('paused');
  }, [clearTransientState]);

  const startSharing = useCallback(() => {
    userPausedRef.current = false;
    if (!enabled) return;
    beginWatch();
  }, [enabled, beginWatch]);

  useEffect(() => {
    if (!enabled) {
      clearTransientState();
      setStatus('idle');
      return;
    }

    if (userPausedRef.current) {
      setStatus('paused');
      return;
    }

    beginWatch();

    return () => {
      clearTransientState();
    };
  }, [enabled, beginWatch, clearTransientState]);

  return useMemo(
    () => ({
      position,
      status,
      lowAccuracyWarning,
      stopSharing,
      startSharing,
    }),
    [position, status, lowAccuracyWarning, stopSharing, startSharing],
  );
}
