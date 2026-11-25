import type { FastifyPluginAsync } from 'fastify';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { AppError } from '../../shared/app-error.js';
import type { TripEventsHub } from '../live-trips/events.js';
import {
  AlternativesSearchBodySchema,
  AlternativesSearchResponseSchema,
  ApplyAlternativeBodySchema,
  IdempotencyHeaderSchema,
  LiveTripSchema,
  ProblemDetailsSchema,
  TripIdParamsSchema,
} from './schemas.js';
import { AlternativesService } from './service.js';

export interface AlternativesRoutesOptions {
  eventsHub: TripEventsHub;
  onServiceReady?: (service: AlternativesService) => void;
}

export const alternativesRoutes: FastifyPluginAsync<AlternativesRoutesOptions> = async (
  app,
  opts,
) => {
  const typedApp = app.withTypeProvider<TypeBoxTypeProvider>();
  const cdnBaseUrl = process.env.CDN_BASE_URL ?? 'http://localhost:9000/travelbuddy-media';

  const service = new AlternativesService({
    pg: app.pg,
    redis: app.redis,
    eventsHub: opts.eventsHub,
    cdnBaseUrl,
  });
  opts.onServiceReady?.(service);

  // §2.2: All alternatives responses use Cache-Control: no-store (live/transient state)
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

  // FR-074..079, FR-083, FR-098, BR-014, AC-014 — Search nearby alternative destinations
  typedApp.post('/v1/live-trips/:tripId/alternatives/search', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
      body: AlternativesSearchBodySchema,
      response: {
        200: AlternativesSearchResponseSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.searchAlternatives(
      request.user.id,
      request.params.tripId,
      request.body,
    );
  });

  // FR-080..082, BR-017, AC-015 — Replace an unresolved stop or add an alternative stop
  typedApp.post('/v1/live-trips/:tripId/alternatives/apply', {
    preHandler: [app.authenticate, userRateLimit],
    schema: {
      params: TripIdParamsSchema,
      headers: IdempotencyHeaderSchema,
      body: ApplyAlternativeBodySchema,
      response: {
        200: LiveTripSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
        422: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.applyAlternative(
      request.user.id,
      request.params.tripId,
      request.body,
      request.headers['idempotency-key'],
    );
  });
};
