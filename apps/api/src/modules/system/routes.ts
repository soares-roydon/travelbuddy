// §4.1 System routes — /healthz (liveness), /readyz (readiness)
import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsync } from 'fastify';

export const systemRoutes: FastifyPluginAsync = async (app) => {
  // Liveness probe — always 200 if the process is up
  app.get('/healthz', {
    schema: {
      response: { 200: Type.Object({ status: Type.Literal('ok') }) },
    },
  }, async () => {
    return { status: 'ok' as const };
  });

  // Readiness probe — checks Postgres and Redis; 503 if either fails
  app.get('/readyz', {
    schema: {
      response: {
        200: Type.Object({ status: Type.Literal('ok') }),
        503: Type.Object({
          status: Type.Literal('error'),
          checks: Type.Object({
            postgres: Type.String(),
            redis: Type.String(),
          }),
        }),
      },
    },
  }, async (_request, reply) => {
    const checks: Record<string, string> = {};
    let healthy = true;

    try {
      await app.pg.query('SELECT 1');
      checks.postgres = 'ok';
    } catch {
      checks.postgres = 'fail';
      healthy = false;
    }

    try {
      await app.redis.ping();
      checks.redis = 'ok';
    } catch {
      checks.redis = 'fail';
      healthy = false;
    }

    if (!healthy) {
      return reply.status(503).send({ status: 'error' as const, checks });
    }
    return { status: 'ok' as const };
  });
};
