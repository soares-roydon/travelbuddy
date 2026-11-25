import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { InternalMediaResultBodySchema } from '@travelbuddy/contracts';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../../shared/app-error.js';
import { InternalService, verifyServiceToken } from './service.js';

export const internalRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const service = new InternalService(app.pg);

  app.addHook('onSend', async (_request, reply) => {
    if (!reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
  });

  const verifyInternalAuth = async (request: FastifyRequest): Promise<void> => {
    const expectedToken = process.env.MEDIA_SERVICE_TOKEN;
    if (!verifyServiceToken(request.headers.authorization, expectedToken)) {
      throw new AppError('unauthorized', 401, 'Missing or invalid service token');
    }
  };

  // FR-087, FR-105, NFR-008, AC-017 — Media worker processing callback (Internal)
  app.post('/internal/v1/media/results', {
    preHandler: [verifyInternalAuth],
    schema: {
      body: InternalMediaResultBodySchema,
    },
  }, async (request, reply) => {
    await service.processMediaResult(request.body);
    return reply.status(204).send();
  });
};
