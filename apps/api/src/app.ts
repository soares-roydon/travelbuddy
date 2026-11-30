import type { IncomingMessage, ServerResponse } from 'node:http';
import Fastify from 'fastify';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import type { FastifyInstance } from 'fastify';
import { createApiLoggerOptions } from './shared/logger.js';

import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';

import { errorHandler } from './plugins/error-handler.js';
import { dbPlugin } from './plugins/db.js';
import { redisPlugin } from './plugins/redis.js';
import { authPlugin } from './plugins/auth.js';
import { storagePlugin } from './plugins/storage.js';
import { routingPlugin } from './plugins/routing.js';
import { systemRoutes } from './modules/system/routes.js';
import { placesRoutes } from './modules/places/routes.js';
import { identityRoutes } from './modules/identity/routes.js';
import type { GoogleTokenVerifier } from './modules/identity/google.js';
import { reviewsRoutes } from './modules/reviews/routes.js';
import { internalRoutes } from './modules/internal/routes.js';
import { itinerariesRoutes } from './modules/itineraries/routes.js';
import { routesApiRoutes } from './modules/routes-api/routes.js';
import { TripEventsHub } from './modules/live-trips/events.js';
import { liveTripsRoutes } from './modules/live-trips/routes.js';
import type { WsAlternativesHandler } from './modules/live-trips/ws.js';
import { alternativesRoutes } from './modules/alternatives/routes.js';

export interface BuildAppOptions {
  logger?: boolean | object;
  googleTokenVerifier?: GoogleTokenVerifier;
}

export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    genReqId: () => `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`,
    ajv: { customOptions: { removeAdditional: false, allErrors: true } },
  }).withTypeProvider<TypeBoxTypeProvider>();

  // §10: Registration order —
  // helmet, cors, cookie, rate-limit, websocket, error handler,
  // db, redis, auth, storage, routing, then modules.

  await app.register(helmet, { global: true });
  await app.register(cors, {
    origin: (process.env.CORS_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean),
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'If-Match'],
    exposedHeaders: ['x-request-id', 'ETag', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'],
  });
  await app.register(cookie, { secret: process.env.COOKIE_SECRET });
  await app.register(rateLimit, { global: false }); // applied per-route
  await app.register(websocket);

  // Error handler (RFC 9457)
  await app.register(errorHandler);

  // Infrastructure plugins
  await app.register(dbPlugin);
  await app.register(redisPlugin);
  await app.register(authPlugin);
  await app.register(storagePlugin);
  await app.register(routingPlugin);

  // System routes (healthz, readyz)
  await app.register(systemRoutes);

  // Domain modules
  await app.register(placesRoutes);
  await app.register(identityRoutes, {
    googleTokenVerifier: opts.googleTokenVerifier,
  });
  // Feature modules
  await app.register(reviewsRoutes);
  await app.register(internalRoutes);
  await app.register(itinerariesRoutes);
  await app.register(routesApiRoutes);

  const tripEventsHub = new TripEventsHub(app.redis);
  app.addHook('onClose', async () => {
    await tripEventsHub.close();
  });

  let alternativesHandler: WsAlternativesHandler | null = null;
  await app.register(alternativesRoutes, {
    eventsHub: tripEventsHub,
    onServiceReady: (service) => {
      alternativesHandler = service;
    },
  });
  await app.register(liveTripsRoutes, {
    eventsHub: tripEventsHub,
    getAlternativesHandler: () => alternativesHandler,
  });

  return app;
}

let serverlessAppPromise: Promise<FastifyInstance> | null = null;

async function getServerlessApp(): Promise<FastifyInstance> {
  if (!serverlessAppPromise) {
    serverlessAppPromise = buildApp({ logger: createApiLoggerOptions() })
      .then(async (app) => {
        await app.ready();
        return app;
      })
      .catch((err) => {
        serverlessAppPromise = null;
        throw err;
      });
  }
  return serverlessAppPromise;
}

/**
 * Serverless HTTP entrypoint for Vercel Node runtime (`@vercel/node`).
 * Reuses a warm Fastify instance across invocations without binding a port.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getServerlessApp();
  await new Promise<void>((resolve) => {
    const onDone = () => {
      res.removeListener('finish', onDone);
      res.removeListener('close', onDone);
      resolve();
    };
    res.once('finish', onDone);
    res.once('close', onDone);
    app.server.emit('request', req, res);
    if (res.writableEnded) {
      onDone();
    }
  });
}
