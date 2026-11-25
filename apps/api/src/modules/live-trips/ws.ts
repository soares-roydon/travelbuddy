import {
  FormatRegistry,
  type Static,
} from '@sinclair/typebox';
import { TypeCompiler } from '@sinclair/typebox/compiler';
import {
  WsClientAuthSchema,
  WsClientMessageSchema,
  type AlternativeResult,
  type Coordinates,
  type LiveTrip,
  type WsClientMessage,
  type WsServerMessage,
} from '@travelbuddy/contracts';
import type { WebSocket as WsSocket } from '@fastify/websocket';
import { AppError } from '../../shared/app-error.js';
import {
  DEFAULT_DETECTOR_CONFIG,
  evaluateArrival,
  type ArrivalCandidate,
  type CurrentStopTarget,
  type DetectorConfig,
} from './detector.js';
import type { ActiveTripSocket, TripEventsHub } from './events.js';
import type { LiveTripsService } from './service.js';

const MAX_FRAME_BYTES = 16 * 1024; // 16 KB (API §5.2)
const AUTH_TIMEOUT_MS = 5_000;
const POSITION_TTL_MS = 120_000; // 2 minutes (FR-097, API §5.3)
const SWEEP_INTERVAL_MS = 30_000; // 30 seconds (API §5.3)
const IDLE_TIMEOUT_MS = 15 * 60_000; // 15 minutes (API §5.2)

const UUID_FORMAT_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

if (!FormatRegistry.Has('uuid')) {
  FormatRegistry.Set('uuid', (v) => UUID_FORMAT_RE.test(v));
}
if (!FormatRegistry.Has('date-time')) {
  FormatRegistry.Set('date-time', (v) => {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v)) {
      return false;
    }
    return !Number.isNaN(Date.parse(v));
  });
}

const compiledClientAuth = TypeCompiler.Compile(WsClientAuthSchema);
const compiledClientMessage = TypeCompiler.Compile(WsClientMessageSchema);

// API §5.3: Lives only on the active WebSocket session object in the Node process (never persisted)
interface SessionState {
  lastFix: { lat: number; lng: number; accuracyM: number; receivedAt: number } | null;
  candidate: ArrivalCandidate | null;
  lastActivityAt: number;
}

export interface WsAlternativesHandler {
  searchFromPosition(
    userId: string,
    tripId: string,
    input: {
      origin: Coordinates;
      limit?: number;
      groupIds?: string[];
      interestIds?: string[];
      maxStraightLineM?: number;
    },
  ): Promise<AlternativeResult[]>;
}

export interface WsConnectionDeps {
  tripId: string;
  service: LiveTripsService;
  eventsHub: TripEventsHub;
  getAlternativesHandler: () => WsAlternativesHandler | null;
  authTimeoutMs?: number;
  positionTtlMs?: number;
  sweepIntervalMs?: number;
  idleTimeoutMs?: number;
  detectorConfig?: Partial<DetectorConfig>;
}

type WsClientAuth = Static<typeof WsClientAuthSchema>;

type WsRawData = Buffer | ArrayBuffer | Buffer[];

function rawMessageByteLength(raw: WsRawData): number {
  if (Buffer.isBuffer(raw)) return raw.byteLength;
  if (Array.isArray(raw)) return raw.reduce((sum, buf) => sum + buf.byteLength, 0);
  if (raw instanceof ArrayBuffer) return raw.byteLength;
  return Buffer.byteLength(String(raw));
}

function rawMessageToString(raw: WsRawData): string {
  if (Buffer.isBuffer(raw)) return raw.toString('utf-8');
  if (Array.isArray(raw)) return Buffer.concat(raw).toString('utf-8');
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString('utf-8');
  return String(raw);
}

function sendFrame(socket: WsSocket, message: WsServerMessage): void {
  if (socket.readyState === socket.OPEN) {
    socket.send(JSON.stringify(message));
  }
}

function getCurrentStopTarget(
  trip: LiveTrip,
  arrivalRadiusByStopId: Map<string, number | null>,
): CurrentStopTarget | null {
  if (!trip.currentStopId) return null;
  const stop = trip.stops.find((s) => s.id === trip.currentStopId && s.status === 'current');
  if (!stop) return null;
  return {
    id: stop.id,
    location: stop.place.location,
    arrivalRadiusM: arrivalRadiusByStopId.get(stop.id) ?? null,
  };
}

/**
 * Handles a single native WebSocket connection for `GET /v1/live-trips/:tripId/ws` (API §5).
 * Live coordinates exist strictly in the local `session` object and are never logged or persisted.
 */
export function attachLiveTripSocket(socket: WsSocket, deps: WsConnectionDeps): void {
  const authTimeoutMs = deps.authTimeoutMs ?? AUTH_TIMEOUT_MS;
  const positionTtlMs = deps.positionTtlMs ?? POSITION_TTL_MS;
  const sweepIntervalMs = deps.sweepIntervalMs ?? SWEEP_INTERVAL_MS;
  const idleTimeoutMs = deps.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
  const detectorConfig: DetectorConfig = {
    ...DEFAULT_DETECTOR_CONFIG,
    ...deps.detectorConfig,
  };

  const session: SessionState = {
    lastFix: null,
    candidate: null,
    lastActivityAt: Date.now(),
  };

  let authenticated = false;
  let authenticating = false;
  let closed = false;
  let userId: string | null = null;
  let cachedTrip: LiveTrip | null = null;
  let arrivalRadiusByStopId = new Map<string, number | null>();

  let authTimer: ReturnType<typeof setTimeout> | null = null;
  let sweepTimer: ReturnType<typeof setInterval> | null = null;

  const clearTimers = () => {
    if (authTimer !== null) {
      clearTimeout(authTimer);
      authTimer = null;
    }
    if (sweepTimer !== null) {
      clearInterval(sweepTimer);
      sweepTimer = null;
    }
  };

  const discardPositionState = () => {
    session.lastFix = null;
    session.candidate = null;
  };

  const activeEntry: ActiveTripSocket = {
    send(msg) {
      if (msg.type === 'trip.state') {
        cachedTrip = msg.payload;
        arrivalRadiusByStopId.clear();
      }
      sendFrame(socket, msg);
    },
    closeWithReason(reason, closeCode) {
      closed = true;
      clearTimers();
      discardPositionState();
      sendFrame(socket, { type: 'session.closed', payload: { reason } });
      if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
        socket.close(closeCode);
      }
    },
    cleanup() {
      closed = true;
      clearTimers();
      discardPositionState();
    },
  };

  const failAuth = (code: 'invalid_ticket' | 'trip_not_active', message: string, closeCode: number) => {
    closed = true;
    clearTimers();
    discardPositionState();
    sendFrame(socket, { type: 'error', payload: { code, message } });
    if (socket.readyState === socket.OPEN || socket.readyState === socket.CONNECTING) {
      socket.close(closeCode);
    }
  };

  authTimer = setTimeout(() => {
    if (!authenticated && !closed) {
      failAuth('invalid_ticket', 'Authentication timeout', 4401);
    }
  }, authTimeoutMs);

  const startSweep = () => {
    sweepTimer = setInterval(() => {
      if (closed) return;
      const now = Date.now();
      if (session.lastFix && now - session.lastFix.receivedAt > positionTtlMs) {
        discardPositionState();
      }
      if (now - session.lastActivityAt > idleTimeoutMs) {
        void deps.eventsHub.unregisterSocket(deps.tripId, activeEntry);
        activeEntry.closeWithReason('idle_timeout', 4408);
      }
    }, sweepIntervalMs);
  };

  // Serialize async message processing per socket so frames are handled in arrival order
  let processingChain = Promise.resolve();

  const handleAuthenticatedMessage = async (msg: WsClientMessage): Promise<void> => {
    if (closed || !userId) return;

    if (msg.type === 'auth') {
      sendFrame(socket, {
        type: 'error',
        payload: { code: 'invalid_message', message: 'Already authenticated' },
      });
      return;
    }

    if (msg.type === 'ping') {
      sendFrame(socket, {
        type: 'pong',
        payload: { ts: msg.payload?.ts ?? new Date().toISOString() },
      });
      return;
    }

    if (msg.type === 'position') {
      // BR-019, NFR-031: Never log or persist coordinates
      const now = Date.now();
      session.lastActivityAt = now;

      if (msg.payload.accuracyM > 50) {
        // API §5.2: Drop fixes with accuracyM > 50
        return;
      }

      session.lastFix = {
        lat: msg.payload.lat,
        lng: msg.payload.lng,
        accuracyM: msg.payload.accuracyM,
        receivedAt: now,
      };

      // Refresh stop metadata if trip is missing or currentStopId isn't in our radius map
      if (
        !cachedTrip ||
        (cachedTrip.currentStopId !== null && !arrivalRadiusByStopId.has(cachedTrip.currentStopId))
      ) {
        const loaded = await deps.service.getTripWithArrivalMeta(userId, deps.tripId);
        if (!loaded || loaded.trip.status !== 'active') return;
        cachedTrip = loaded.trip;
        arrivalRadiusByStopId = loaded.arrivalRadiusByStopId;
      }

      const target = getCurrentStopTarget(cachedTrip, arrivalRadiusByStopId);
      const evaluation = evaluateArrival(
        session.candidate,
        target,
        session.lastFix,
        detectorConfig,
      );
      session.candidate = evaluation.nextCandidate;

      if (evaluation.detected && target) {
        const visitedAtIso = new Date(now).toISOString();
        const updated = await deps.service.autoMarkStopVisited(
          userId,
          deps.tripId,
          target.id,
          visitedAtIso,
        );
        if (updated) {
          cachedTrip = updated.trip;
          arrivalRadiusByStopId = updated.arrivalRadiusByStopId;
          // API §5.2: arrival.detected is sent before matching trip.state
          sendFrame(socket, {
            type: 'arrival.detected',
            payload: { stopId: target.id, visitedAt: visitedAtIso },
          });
          await deps.eventsHub.publishTripState(updated.trip);
        }
      }
      return;
    }

    if (msg.type === 'alternatives.request') {
      const now = Date.now();
      session.lastActivityAt = now;

      if (!session.lastFix || now - session.lastFix.receivedAt > positionTtlMs) {
        discardPositionState();
        sendFrame(socket, {
          type: 'alternatives.response',
          requestId: msg.requestId,
          payload: { ok: false, code: 'no_position' },
        });
        return;
      }

      const handler = deps.getAlternativesHandler();
      if (!handler) {
        sendFrame(socket, {
          type: 'alternatives.response',
          requestId: msg.requestId,
          payload: { ok: false, code: 'service_unavailable' },
        });
        return;
      }

      try {
        const items = await handler.searchFromPosition(userId, deps.tripId, {
          origin: { lat: session.lastFix.lat, lng: session.lastFix.lng },
          limit: msg.payload.limit,
          groupIds: msg.payload.groupIds,
          interestIds: msg.payload.interestIds,
          maxStraightLineM: msg.payload.maxStraightLineM,
        });
        sendFrame(socket, {
          type: 'alternatives.response',
          requestId: msg.requestId,
          payload: { ok: true, items },
        });
      } catch (err) {
        const code = err instanceof AppError ? err.code : 'internal_error';
        sendFrame(socket, {
          type: 'alternatives.response',
          requestId: msg.requestId,
          payload: { ok: false, code },
        });
      }
      return;
    }

    if (msg.type === 'stop.mark') {
      session.lastActivityAt = Date.now();
      try {
        const trip = await deps.service.markStop(
          userId,
          deps.tripId,
          msg.payload.stopId,
          {
            status: msg.payload.status,
            expectedVersion: msg.payload.expectedVersion,
          },
          msg.payload.idempotencyKey,
        );
        cachedTrip = trip;
        sendFrame(socket, {
          type: 'stop.mark.ack',
          requestId: msg.requestId,
          payload: { ok: true, trip },
        });
      } catch (err) {
        if (err instanceof AppError) {
          const latest = err.extras?.latest as LiveTrip | undefined;
          sendFrame(socket, {
            type: 'stop.mark.ack',
            requestId: msg.requestId,
            payload: latest
              ? { ok: false, code: err.code, latest }
              : { ok: false, code: err.code },
          });
          return;
        }
        sendFrame(socket, {
          type: 'stop.mark.ack',
          requestId: msg.requestId,
          payload: { ok: false, code: 'internal_error' },
        });
      }
    }
  };

  const handleAuthMessage = async (parsed: unknown): Promise<void> => {
    if (closed || authenticated || authenticating) return;
    authenticating = true;

    try {
      if (!compiledClientAuth.Check(parsed)) {
        failAuth('invalid_ticket', 'First message must be auth with ticket', 4401);
        return;
      }

      const authMsg = parsed as WsClientAuth;
      const ticketData = await deps.service.consumeWsTicket(authMsg.payload.ticket);
      if (!ticketData || ticketData.tripId !== deps.tripId) {
        failAuth('invalid_ticket', 'Invalid or expired ticket', 4401);
        return;
      }

      const loaded = await deps.service.getTripWithArrivalMeta(ticketData.userId, deps.tripId);
      if (!loaded || loaded.trip.status !== 'active') {
        failAuth('trip_not_active', 'Trip not found or not active', 4404);
        return;
      }

      if (closed) return;

      if (authTimer !== null) {
        clearTimeout(authTimer);
        authTimer = null;
      }

      authenticated = true;
      userId = ticketData.userId;
      cachedTrip = loaded.trip;
      arrivalRadiusByStopId = loaded.arrivalRadiusByStopId;
      session.lastActivityAt = Date.now();

      await deps.eventsHub.registerSocket(deps.tripId, activeEntry);
      if (closed) return;

      startSweep();
      sendFrame(socket, { type: 'trip.state', payload: loaded.trip });
    } catch {
      if (!closed) {
        failAuth('invalid_ticket', 'Authentication failed', 4401);
      }
    } finally {
      authenticating = false;
    }
  };

  socket.on('message', (raw: WsRawData) => {
    if (closed) return;

    if (rawMessageByteLength(raw) > MAX_FRAME_BYTES) {
      sendFrame(socket, {
        type: 'error',
        payload: { code: 'payload_too_large', message: 'Frame exceeds 16 KB limit' },
      });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawMessageToString(raw));
    } catch {
      if (!authenticated) {
        failAuth('invalid_ticket', 'Malformed JSON during authentication', 4401);
      } else {
        sendFrame(socket, {
          type: 'error',
          payload: { code: 'invalid_message', message: 'Invalid JSON frame' },
        });
      }
      return;
    }

    processingChain = processingChain
      .then(async () => {
        if (closed) return;
        if (!authenticated) {
          await handleAuthMessage(parsed);
          return;
        }
        if (!compiledClientMessage.Check(parsed)) {
          const reqId =
            typeof parsed === 'object' &&
            parsed !== null &&
            typeof (parsed as Record<string, unknown>).requestId === 'string'
              ? ((parsed as Record<string, unknown>).requestId as string)
              : undefined;
          sendFrame(socket, {
            type: 'error',
            ...(reqId ? { requestId: reqId } : {}),
            payload: { code: 'invalid_message', message: 'Invalid WebSocket message payload' },
          });
          return;
        }
        await handleAuthenticatedMessage(parsed as WsClientMessage);
      })
      .catch(() => {
        if (!closed) {
          sendFrame(socket, {
            type: 'error',
            payload: { code: 'internal_error', message: 'Failed to process message' },
          });
        }
      });
  });

  socket.on('close', () => {
    closed = true;
    clearTimers();
    discardPositionState();
    void deps.eventsHub.unregisterSocket(deps.tripId, activeEntry);
  });

  socket.on('error', () => {
    closed = true;
    clearTimers();
    discardPositionState();
    void deps.eventsHub.unregisterSocket(deps.tripId, activeEntry);
  });
}
