// §2.4, §10 — Real JWT verification via @fastify/jwt
// Decorates app.authenticate as a preHandler; sets request.user = { id }
import fp from 'fastify-plugin';
import fastifyJwt from '@fastify/jwt';
import type { FastifyRequest, FastifyReply } from 'fastify';
import { AppError } from '../shared/app-error.js';

// Type augmentation so request.user is typed everywhere
declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string; iat: number; exp: number };
    user: { id: string };
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export const authPlugin = fp(async (app) => {
  // Register @fastify/jwt — decorates app.jwt, request.jwtVerify, reply.jwtSign
  await app.register(fastifyJwt, {
    secret: process.env.JWT_ACCESS_SECRET ?? 'dev-access-secret-change-in-prod-32chars',
    sign: { expiresIn: '15m' },
  });

  // app.authenticate — usable as onRequest / preHandler in route config
  app.decorate('authenticate', async function authenticate(
    request: FastifyRequest,
    _reply: FastifyReply,
  ) {
    try {
      const payload = await request.jwtVerify<{ sub: string }>();
      // Map JWT `sub` claim to our User shape (FR-001)
      request.user = { id: payload.sub };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      const isExpired = msg.toLowerCase().includes('expired') ||
        (err as Record<string, unknown>)?.code === 'FST_JWT_AUTHORIZATION_TOKEN_EXPIRED';
      if (isExpired) {
        throw new AppError('token_expired', 401, 'Access token expired');
      }
      throw new AppError('unauthorized', 401, 'Missing or invalid access token');
    }
  });
});
