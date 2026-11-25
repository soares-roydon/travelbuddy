import type { FastifyPluginAsync } from 'fastify';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { AppError } from '../../shared/app-error.js';
import type { DetectorConfig } from './detector.js';
import type { TripEventsHub } from './events.js';
import {
  IdempotencyHeaderSchema,
  ListLiveTripsQuerySchema,
  LiveTripRoutesResponseSchema,
  LiveTripSchema,
  LiveTripSummaryPageSchema,
  MarkStopBodySchema,
  ProblemDetailsSchema,
  StartLiveTripBodySchema,
  TripIdParamsSchema,
  TripStopParamsSchema,
  WsTicketResponseSchema,
} from './schemas.js';
import { LiveTripsService } from './service.js';
import { attachLiveTripSocket, type WsAlternativesHandler } from './ws.js';

export interface LiveTripsRoutesOptions {
  eventsHub: TripEventsHub;
  getAlternativesHandler?: () => WsAlternativesHandler | null;
  wsTimeouts?: {
    authTimeoutMs?: number;
    positionTtlMs?: number;
    sweepIntervalMs?: number;
    idleTimeoutMs?: number;
  };
  detectorConfig?: Partial<DetectorConfig>;
}

export const liveTripsRoutes: FastifyPluginAsync<LiveTripsRoutesOptions> = async (app, opts) => {
  const typedApp = app.withTypeProvider<TypeBoxTypeProvider>();
  const cdnBaseUrl = process.env.CDN_BASE_URL ?? 'http://localhost:9000/travelbuddy-media';

  const service = new LiveTripsService({
    pg: app.pg,
    redis: app.redis,
    routingAdapter: app.routingAdapter,
    eventsHub: opts.eventsHub,
    cdnBaseUrl,
  });

  // §2.2: All live-trip responses use Cache-Control: no-store (live/transient state)
  typedApp.addHook('onSend', async (_request, reply) => {
    if (!reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
  });

  const userRateLimit = app.rateLimit({
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    enableDraftSpec: true,
    errorResponseBuilder: (_req, context) =>
      new AppError('rate_limited', 429, `Rate limit exceeded, retry in ${context.after}`),
  });

  // FR-061, AC-011 — Start a live trip from an owned itinerary day (User)
  typedApp.post('/v1/live-trips', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      headers: IdempotencyHeaderSchema,
      body: StartLiveTripBodySchema,
      response: {
        201: LiveTripSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
        422: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const trip = await service.startTrip(
      request.user.id,
      request.body,
      request.headers['idempotency-key'],
    );
    return reply.status(201).send(trip);
  });

  // FR-064, FR-065, AC-011 — Get caller's active live trip (User)
  typedApp.get('/v1/live-trips/active', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      response: {
        200: LiveTripSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.getActiveTrip(request.user.id);
  });

  // FR-072 — List caller's live trip history (statuses and counts only, never locations)
  typedApp.get('/v1/live-trips', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      querystring: ListLiveTripsQuerySchema,
      response: {
        200: LiveTripSummaryPageSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.listTrips(request.user.id, request.query);
  });

  // FR-064, FR-065, FR-072 — Get a specific live trip (User, owner only)
  typedApp.get('/v1/live-trips/:tripId', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
      response: {
        200: LiveTripSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.getTripById(request.user.id, request.params.tripId);
  });

  // FR-096, API §4.6, §5.1 — Mint single-use 30s WebSocket authentication ticket
  typedApp.post('/v1/live-trips/:tripId/ws-ticket', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
      response: {
        200: WsTicketResponseSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.createWsTicket(request.user.id, request.params.tripId);
  });

  // FR-069, FR-070, BR-011, BR-013, AC-013, AC-023 — REST stop status mutation
  typedApp.patch('/v1/live-trips/:tripId/stops/:stopId', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripStopParamsSchema,
      headers: IdempotencyHeaderSchema,
      body: MarkStopBodySchema,
      response: {
        200: LiveTripSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.markStop(
      request.user.id,
      request.params.tripId,
      request.params.stopId,
      request.body,
      request.headers['idempotency-key'],
    );
  });

  // FR-082, NFR-014 — Route legs between remaining unresolved stops (with 2s fallback to estimated)
  typedApp.get('/v1/live-trips/:tripId/routes', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
      response: {
        200: LiveTripRoutesResponseSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.getTripRoutes(request.user.id, request.params.tripId);
  });

  // FR-071, FR-097 — End an active live trip (idempotent) and close active WebSocket
  typedApp.post('/v1/live-trips/:tripId/end', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
      response: {
        200: LiveTripSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.endTrip(request.user.id, request.params.tripId);
  });

  // OI-015, API §4.6 — Delete an ended live trip record
  typedApp.delete('/v1/live-trips/:tripId', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
    },
  }, async (request, reply) => {
    await service.deleteTrip(request.user.id, request.params.tripId);
    return reply.status(204).send();
  });

  // FR-062, FR-066..070, FR-096, FR-097, BR-019, NFR-030..032 — Native WebSocket endpoint
  typedApp.get('/v1/live-trips/:tripId/ws', {
    websocket: true,
    schema: {
      params: TripIdParamsSchema,
    },
  }, (socket, request) => {
    attachLiveTripSocket(socket, {
      tripId: request.params.tripId,
      service,
      eventsHub: opts.eventsHub,
      getAlternativesHandler: opts.getAlternativesHandler ?? (() => null),
      authTimeoutMs: opts.wsTimeouts?.authTimeoutMs,
      positionTtlMs: opts.wsTimeouts?.positionTtlMs,
      sweepIntervalMs: opts.wsTimeouts?.sweepIntervalMs,
      idleTimeoutMs: opts.wsTimeouts?.idleTimeoutMs,
      detectorConfig: opts.detectorConfig,
    });
  });
};
