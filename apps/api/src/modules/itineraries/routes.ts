// §4.4 Itineraries routes (FR-026..051, FR-100..103, AC-005..010, AC-020..021, AC-024)
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { AppError } from '../../shared/app-error.js';
import {
  GenerateItineraryBodySchema,
  IdempotencyHeaderSchema,
  IfMatchHeaderSchema,
  ItineraryDraftSchema,
  ItineraryIdParamsSchema,
  ItineraryInputSchema,
  ItinerarySchema,
  ItinerarySummaryPageSchema,
  PaginationQuerySchema,
  PatchItineraryBodySchema,
  ProblemDetailsSchema,
  RoutesResponseSchema,
} from './schemas.js';
import { ItinerariesService } from './service.js';

const DEFAULT_CDN_BASE_URL = 'http://localhost:9000/travelbuddy-media';

export const itinerariesRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const service = new ItinerariesService({
    pg: app.pg,
    redis: app.redis,
    routingAdapter: app.routingAdapter,
    cdnBaseUrl: process.env.CDN_BASE_URL ?? DEFAULT_CDN_BASE_URL,
  });

  // §2.10: All itinerary responses are non-cacheable
  app.addHook('onSend', async (_request, reply) => {
    if (!reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
  });

  // §2.8: 6 requests per minute per user for itinerary generation
  const generateRateLimit = app.rateLimit({
    max: 6,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    enableDraftSpec: true,
    errorResponseBuilder: (_req, context) =>
      new AppError('rate_limited', 429, `Generation rate limit exceeded, retry in ${context.after}`),
  });

  // §2.8: 120 requests per minute per user for standard endpoints
  const defaultRateLimit = app.rateLimit({
    max: 120,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    enableDraftSpec: true,
    errorResponseBuilder: (_req, context) =>
      new AppError('rate_limited', 429, `Rate limit exceeded, retry in ${context.after}`),
  });

  // FR-026..040, FR-100..103, BR-001, AC-005..009, AC-021 — Generate an unsaved itinerary draft (User)
  app.post('/v1/itineraries/generate', {
    preHandler: [app.authenticate, generateRateLimit],
    schema: {
      body: GenerateItineraryBodySchema,
      response: {
        200: ItineraryDraftSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        422: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.generate(request.body);
  });

  // FR-041, FR-042, FR-102, AC-010, AC-024 — Save a new itinerary (User, optional Idempotency-Key)
  app.post('/v1/itineraries', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      headers: IdempotencyHeaderSchema,
      body: ItineraryInputSchema,
      response: {
        201: ItinerarySchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
        422: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const idempotencyKey = request.headers['idempotency-key'];
    const itinerary = await service.create(request.user.id, request.body, idempotencyKey);
    reply.header('Location', `/v1/itineraries/${itinerary.id}`);
    reply.header('ETag', `"${itinerary.version}"`);
    return reply.status(201).send(itinerary);
  });

  // FR-043, AC-010 — List caller's saved itineraries newest first (User)
  app.get('/v1/itineraries', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      querystring: PaginationQuerySchema,
      response: {
        200: ItinerarySummaryPageSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.list(request.user.id, request.query);
  });

  // FR-043, AC-010, AC-020 — Get a saved itinerary by ID with ETag (User, owner only)
  app.get('/v1/itineraries/:itineraryId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ItineraryIdParamsSchema,
      response: {
        200: ItinerarySchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const itinerary = await service.getById(request.user.id, request.params.itineraryId);
    reply.header('ETag', `"${itinerary.version}"`);
    return itinerary;
  });

  // FR-044..048, AC-010, AC-020 — Full replacement with If-Match optimistic concurrency (User, owner only)
  app.put('/v1/itineraries/:itineraryId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ItineraryIdParamsSchema,
      headers: IfMatchHeaderSchema,
      body: ItineraryInputSchema,
      response: {
        200: ItinerarySchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
        422: ProblemDetailsSchema,
        428: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const itinerary = await service.replace(
      request.user.id,
      request.params.itineraryId,
      request.headers['if-match'],
      request.body,
    );
    reply.header('ETag', `"${itinerary.version}"`);
    return itinerary;
  });

  // FR-044, AC-010, AC-020 — Patch itinerary title without bumping version (User, owner only)
  app.patch('/v1/itineraries/:itineraryId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ItineraryIdParamsSchema,
      body: PatchItineraryBodySchema,
      response: {
        200: ItinerarySchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const itinerary = await service.patchTitle(
      request.user.id,
      request.params.itineraryId,
      request.body,
    );
    reply.header('ETag', `"${itinerary.version}"`);
    return itinerary;
  });

  // FR-049, AC-010, AC-020 — Delete saved itinerary unless used by active trip (User, owner only)
  app.delete('/v1/itineraries/:itineraryId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ItineraryIdParamsSchema,
      response: {
        204: Type.Null(),
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    await service.remove(request.user.id, request.params.itineraryId);
    return reply.status(204).send(null);
  });

  // FR-050, FR-051, NFR-014 — Get route legs and geometry for a saved itinerary (User, owner only)
  app.get('/v1/itineraries/:itineraryId/routes', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ItineraryIdParamsSchema,
      response: {
        200: RoutesResponseSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        404: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.getRoutes(request.user.id, request.params.itineraryId);
  });
};
