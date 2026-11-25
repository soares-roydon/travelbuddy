import fp from 'fastify-plugin';
import { Redis } from 'ioredis';

declare module 'fastify' {
  interface FastifyInstance {
    redis: Redis;
  }
}

export const redisPlugin = fp(async (app) => {
  const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
    lazyConnect: true,         // don't connect until first command
    maxRetriesPerRequest: 1,   // fail fast per request
  });

  // Prevent unhandled error event crashes when Redis is unreachable
  redis.on('error', (err) => {
    app.log.warn({ err }, 'redis error');
  });

  app.decorate('redis', redis);

  app.addHook('onClose', async () => {
    try { redis.disconnect(); } catch { /* ignore */ }
  });
});
