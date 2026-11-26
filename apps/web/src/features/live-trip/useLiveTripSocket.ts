'use client';

import type {
  AlternativeResult,
  LiveTrip,
  StopStatus,
  WsServerMessage,
} from '@travelbuddy/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { buildWsUrl } from './geometry';
import type { TransientPosition } from './useLiveLocation';

export type WsConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'superseded';

export const WS_RECONNECT_BACKOFF_MS = [1000, 2000, 5000, 10000] as const;
const HEARTBEAT_INTERVAL_MS = 25_000;
const POSITION_THROTTLE_MS = 10_000;
const REQUEST_TIMEOUT_MS = 8_000;

interface PendingRequest<T> {
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface UseLiveTripSocketOptions {
  tripId: string;
  enabled: boolean;
  onTripState: (trip: LiveTrip) => void;
  onArrivalDetected?: (event: { stopId: string; visitedAt: string }) => void;
  onTripEnded?: () => void;
}

export interface UseLiveTripSocketResult {
  connectionState: WsConnectionState;
  reconnectAttempt: number;
  superseded: boolean;
  lastError: string | null;
  sendPosition: (pos: TransientPosition) => void;
  markStopWs: (input: {
    stopId: string;
    status: Exclude<StopStatus, 'current'>;
    expectedVersion: number;
    idempotencyKey: string;
  }) => Promise<LiveTrip>;
  requestAlternativesWs: (params: {
    limit?: number;
    groupIds?: string[];
    interestIds?: string[];
    maxStraightLineM?: number;
  }) => Promise<AlternativeResult[]>;
  reconnectNow: () => void;
  disconnect: () => void;
}

export class WsRequestError extends Error {
  readonly code: string;
  readonly latest?: LiveTrip;

  constructor(code: string, message?: string, latest?: LiveTrip) {
    super(message ?? code);
    this.name = 'WsRequestError';
    this.code = code;
    this.latest = latest;
  }
}

function nextRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Manages the native WebSocket connection for a live trip (`GET /v1/live-trips/:tripId/ws`):
 * - First-message ticket auth (`POST /v1/live-trips/:tripId/ws-ticket`) within 5s, never in URL
 * - 25s ping/pong heartbeat
 * - Throttled ~10s `position` frames (when `accuracyM <= 50`)
 * - Exponential backoff reconnect (`1s, 2s, 5s, 10s`) with REST resync on reconnect
 * - Close code handling (`1000`, `4401`, `4404`, `4408`, `4409`) (FR-062, FR-096, FR-097, AC-023).
 */
export function useLiveTripSocket({
  tripId,
  enabled,
  onTripState,
  onArrivalDetected,
  onTripEnded,
}: UseLiveTripSocketOptions): UseLiveTripSocketResult {
  const [connectionState, setConnectionState] = useState<WsConnectionState>('idle');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [superseded, setSuperseded] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const authenticatedRef = useRef(false);
  const manualStopRef = useRef(false);
  const supersededRef = useRef(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const attemptRef = useRef(0);
  const hasConnectedOnceRef = useRef(false);
  const lastPositionSentAtRef = useRef(0);

  const pendingMarkRef = useRef<Map<string, PendingRequest<LiveTrip>>>(new Map());
  const pendingAltRef = useRef<Map<string, PendingRequest<AlternativeResult[]>>>(new Map());

  const onTripStateRef = useRef(onTripState);
  onTripStateRef.current = onTripState;
  const onArrivalDetectedRef = useRef(onArrivalDetected);
  onArrivalDetectedRef.current = onArrivalDetected;
  const onTripEndedRef = useRef(onTripEnded);
  onTripEndedRef.current = onTripEnded;

  const rejectAllPending = useCallback((reason: string) => {
    for (const [id, entry] of pendingMarkRef.current.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new WsRequestError(reason, 'WebSocket disconnected'));
      pendingMarkRef.current.delete(id);
    }
    for (const [id, entry] of pendingAltRef.current.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new WsRequestError(reason, 'WebSocket disconnected'));
      pendingAltRef.current.delete(id);
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current !== null) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  const closeCurrentSocket = useCallback(
    (code = 1000) => {
      clearTimers();
      authenticatedRef.current = false;
      const ws = socketRef.current;
      socketRef.current = null;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        try {
          ws.close(code);
        } catch {
          // Ignore close errors in teardown
        }
      }
      rejectAllPending('ws_disconnected');
    },
    [clearTimers, rejectAllPending],
  );

  const startHeartbeat = useCallback((ws: WebSocket) => {
    if (heartbeatTimerRef.current !== null) {
      clearInterval(heartbeatTimerRef.current);
    }
    heartbeatTimerRef.current = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN && authenticatedRef.current) {
        ws.send(
          JSON.stringify({
            type: 'ping',
            payload: { ts: new Date().toISOString() },
          }),
        );
      }
    }, HEARTBEAT_INTERVAL_MS);
  }, []);

  const connectRef = useRef<() => Promise<void>>(async () => undefined);

  const scheduleReconnect = useCallback(() => {
    if (!enabledRef.current || manualStopRef.current || supersededRef.current) {
      return;
    }
    if (reconnectTimerRef.current !== null) {
      return;
    }
    const attemptIdx = attemptRef.current;
    const delayMs =
      WS_RECONNECT_BACKOFF_MS[Math.min(attemptIdx, WS_RECONNECT_BACKOFF_MS.length - 1)];
    attemptRef.current = attemptIdx + 1;
    setReconnectAttempt(attemptRef.current);
    setConnectionState('reconnecting');

    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      void connectRef.current();
    }, delayMs);
  }, []);

  const connect = useCallback(async () => {
    if (!enabledRef.current || manualStopRef.current || supersededRef.current) {
      return;
    }
    if (typeof WebSocket === 'undefined') {
      setConnectionState('disconnected');
      return;
    }

    closeCurrentSocket(1000);
    setConnectionState(hasConnectedOnceRef.current ? 'reconnecting' : 'connecting');

    let ticketRes: { ticket: string; wsPath: string };
    try {
      ticketRes = await api.liveTrips.createWsTicket(tripId);
    } catch (err) {
      if (!enabledRef.current || manualStopRef.current) return;
      if (err instanceof ApiError && (err.code === 'trip_not_active' || err.code === 'not_found')) {
        setConnectionState('disconnected');
        onTripEndedRef.current?.();
        return;
      }
      setLastError(err instanceof Error ? err.message : 'Unable to obtain WebSocket ticket');
      scheduleReconnect();
      return;
    }

    if (!enabledRef.current || manualStopRef.current || supersededRef.current) {
      return;
    }

    const wsUrl = buildWsUrl(ticketRes.wsPath);
    const ws = new WebSocket(wsUrl);
    socketRef.current = ws;

    ws.onopen = () => {
      if (socketRef.current !== ws) return;
      ws.send(
        JSON.stringify({
          type: 'auth',
          payload: { ticket: ticketRes.ticket },
        }),
      );
    };

    ws.onmessage = (event) => {
      if (socketRef.current !== ws) return;
      let msg: WsServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as WsServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'trip.state') {
        const wasReconnecting = hasConnectedOnceRef.current && !authenticatedRef.current;
        authenticatedRef.current = true;
        hasConnectedOnceRef.current = true;
        attemptRef.current = 0;
        setReconnectAttempt(0);
        setLastError(null);
        setConnectionState('connected');
        startHeartbeat(ws);
        onTripStateRef.current(msg.payload);

        if (wasReconnecting) {
          void api.liveTrips
            .getById(tripId)
            .then((latest) => {
              onTripStateRef.current(latest);
            })
            .catch(() => undefined);
        }
        return;
      }

      if (msg.type === 'arrival.detected') {
        onArrivalDetectedRef.current?.(msg.payload);
        return;
      }

      if (msg.type === 'stop.mark.ack') {
        const pending = pendingMarkRef.current.get(msg.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingMarkRef.current.delete(msg.requestId);
        if (msg.payload.ok) {
          onTripStateRef.current(msg.payload.trip);
          pending.resolve(msg.payload.trip);
        } else {
          if (msg.payload.latest) {
            onTripStateRef.current(msg.payload.latest);
          }
          pending.reject(
            new WsRequestError(
              msg.payload.code,
              msg.payload.code,
              msg.payload.latest,
            ),
          );
        }
        return;
      }

      if (msg.type === 'alternatives.response') {
        const pending = pendingAltRef.current.get(msg.requestId);
        if (!pending) return;
        clearTimeout(pending.timer);
        pendingAltRef.current.delete(msg.requestId);
        if (msg.payload.ok) {
          pending.resolve(msg.payload.items);
        } else {
          pending.reject(new WsRequestError(msg.payload.code));
        }
        return;
      }

      if (msg.type === 'session.closed') {
        if (msg.payload.reason === 'superseded') {
          supersededRef.current = true;
          setSuperseded(true);
          setConnectionState('superseded');
        } else if (msg.payload.reason === 'trip_ended') {
          manualStopRef.current = true;
          setConnectionState('disconnected');
          onTripEndedRef.current?.();
        }
        return;
      }

      if (msg.type === 'error') {
        setLastError(msg.payload.message);
      }
    };

    ws.onerror = () => {
      if (socketRef.current !== ws) return;
      setLastError('WebSocket connection error');
    };

    ws.onclose = (closeEvent) => {
      if (socketRef.current !== ws) return;
      socketRef.current = null;
      authenticatedRef.current = false;
      clearTimers();
      rejectAllPending('ws_closed');

      if (manualStopRef.current || !enabledRef.current) {
        setConnectionState('disconnected');
        return;
      }

      if (closeEvent.code === 4409 || supersededRef.current) {
        supersededRef.current = true;
        setSuperseded(true);
        setConnectionState('superseded');
        return;
      }

      if (closeEvent.code === 1000 || closeEvent.code === 4404) {
        setConnectionState('disconnected');
        if (closeEvent.code === 4404) {
          onTripEndedRef.current?.();
        }
        return;
      }

      // 4401, 4408, 1006, etc.: reconnect with backoff
      scheduleReconnect();
    };
  }, [tripId, closeCurrentSocket, scheduleReconnect, startHeartbeat, clearTimers, rejectAllPending]);

  connectRef.current = connect;

  useEffect(() => {
    if (!enabled) {
      manualStopRef.current = true;
      closeCurrentSocket(1000);
      setConnectionState('idle');
      return;
    }

    manualStopRef.current = false;
    supersededRef.current = false;
    setSuperseded(false);
    hasConnectedOnceRef.current = false;
    attemptRef.current = 0;
    setReconnectAttempt(0);

    void connect();

    return () => {
      manualStopRef.current = true;
      closeCurrentSocket(1000);
    };
  }, [enabled, tripId, connect, closeCurrentSocket]);

  const sendPosition = useCallback((pos: TransientPosition) => {
    if (pos.accuracyM > 50) return;
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !authenticatedRef.current) {
      return;
    }
    const now = Date.now();
    if (now - lastPositionSentAtRef.current < POSITION_THROTTLE_MS) {
      return;
    }
    lastPositionSentAtRef.current = now;
    ws.send(
      JSON.stringify({
        type: 'position',
        payload: {
          lat: pos.lat,
          lng: pos.lng,
          accuracyM: pos.accuracyM,
          ts: pos.ts,
        },
      }),
    );
  }, []);

  const markStopWs = useCallback(
    (input: {
      stopId: string;
      status: Exclude<StopStatus, 'current'>;
      expectedVersion: number;
      idempotencyKey: string;
    }) => {
      const ws = socketRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !authenticatedRef.current) {
        return Promise.reject(new WsRequestError('ws_unavailable'));
      }

      const requestId = nextRequestId();
      return new Promise<LiveTrip>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingMarkRef.current.delete(requestId);
          reject(new WsRequestError('ws_timeout'));
        }, REQUEST_TIMEOUT_MS);

        pendingMarkRef.current.set(requestId, { resolve, reject, timer });
        ws.send(
          JSON.stringify({
            type: 'stop.mark',
            requestId,
            payload: input,
          }),
        );
      });
    },
    [],
  );

  const requestAlternativesWs = useCallback(
    (params: {
      limit?: number;
      groupIds?: string[];
      interestIds?: string[];
      maxStraightLineM?: number;
    }) => {
      const ws = socketRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN || !authenticatedRef.current) {
        return Promise.reject(new WsRequestError('ws_unavailable'));
      }

      const requestId = nextRequestId();
      return new Promise<AlternativeResult[]>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingAltRef.current.delete(requestId);
          reject(new WsRequestError('ws_timeout'));
        }, REQUEST_TIMEOUT_MS);

        pendingAltRef.current.set(requestId, { resolve, reject, timer });
        ws.send(
          JSON.stringify({
            type: 'alternatives.request',
            requestId,
            payload: params,
          }),
        );
      });
    },
    [],
  );

  const reconnectNow = useCallback(() => {
    manualStopRef.current = false;
    supersededRef.current = false;
    setSuperseded(false);
    attemptRef.current = 0;
    setReconnectAttempt(0);
    void connect();
  }, [connect]);

  const disconnect = useCallback(() => {
    manualStopRef.current = true;
    closeCurrentSocket(1000);
    setConnectionState('disconnected');
  }, [closeCurrentSocket]);

  return useMemo(
    () => ({
      connectionState,
      reconnectAttempt,
      superseded,
      lastError,
      sendPosition,
      markStopWs,
      requestAlternativesWs,
      reconnectNow,
      disconnect,
    }),
    [
      connectionState,
      reconnectAttempt,
      superseded,
      lastError,
      sendPosition,
      markStopWs,
      requestAlternativesWs,
      reconnectNow,
      disconnect,
    ],
  );
}
