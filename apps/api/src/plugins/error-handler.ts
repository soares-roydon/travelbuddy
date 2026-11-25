import fp from 'fastify-plugin';
import type { FastifyError, FastifyInstance } from 'fastify';
import { AppError } from '../shared/app-error.js';

function isValidationError(
  err: unknown,
): err is FastifyError & { validation: NonNullable<FastifyError['validation']> } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'validation' in err &&
    Array.isArray((err as FastifyError).validation)
  );
}

export const errorHandler = fp(async function errorHandlerPlugin(app: FastifyInstance) {
  // §2.9: Add x-request-id to every response
  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  // §2.5: RFC 9457 problem details error handler
  app.setErrorHandler(async (error, request, reply) => {
    // Known domain error
    if (error instanceof AppError) {
      return reply
        .status(error.statusCode)
        .header('content-type', 'application/problem+json')
        .send({
          type: `https://api.travelbuddy.example/problems/${error.code}`,
          title: error.code.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
          status: error.statusCode,
          code: error.code,
          detail: error.detail,
          requestId: request.id,
          ...error.extras,
        });
    }

    // Fastify schema validation error
    if (isValidationError(error)) {
      return reply
        .status(400)
        .header('content-type', 'application/problem+json')
        .send({
          type: 'https://api.travelbuddy.example/problems/validation_failed',
          title: 'Validation Failed',
          status: 400,
          code: 'validation_failed',
          detail: error.message,
          requestId: request.id,
          errors: error.validation.map(v => ({
            path: v.instancePath || `/${(v.params as Record<string, string>)?.missingProperty ?? ''}`,
            message: v.message ?? 'Invalid value',
          })),
        });
    }

    // Unknown / unexpected error — never leak internals
    request.log.error(error);
    return reply
      .status(500)
      .header('content-type', 'application/problem+json')
      .send({
        type: 'https://api.travelbuddy.example/problems/internal_error',
        title: 'Internal Error',
        status: 500,
        code: 'internal_error',
        detail: 'An unexpected error occurred',
        requestId: request.id,
      });
  });
});
