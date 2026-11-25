// §4.5 Routes API (FR-037, FR-051, FR-055, NFR-014)
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import {
  DirectionsBodySchema,
  DirectionsResponseSchema,
  ProblemDetailsSchema,
} from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';
import { RoutesApiService } from './service.js';

export const routesApiRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const service = new RoutesApiService(app.routingAdapter);

  // §2.10: Non-cacheable
  app.addHook('onSend', async (_request, reply) => {
    if (!reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
  });

  // §2.8: 30 requests per minute per user
  const directionsRateLimit = app.rateLimit({
    max: 30,
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    enableDraftSpec: true,
    errorResponseBuilder: (_req, context) =>
      new AppError('rate_limited', 429, `Rate limit exceeded, retry in ${context.after}`),
  });

  // FR-037, FR-051, FR-055, NFR-014 — Point-to-point directions helper for the map
  app.post('/v1/routes/directions', {
    preHandler: [app.authenticate, directionsRateLimit],
    schema: {
      body: DirectionsBodySchema,
      response: {
        200: DirectionsResponseSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        429: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.getDirections(request.body.origin, request.body.destination);
  });
};
