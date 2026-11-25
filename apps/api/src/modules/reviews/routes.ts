import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import type { FastifyRequest } from 'fastify';
import { AppError } from '../../shared/app-error.js';
import {
  CreateMediaUploadBodySchema,
  CreateMediaUploadResponseSchema,
  CreateReviewBodySchema,
  IdempotencyHeaderSchema,
  ListMyReviewsQuerySchema,
  ListPlacePhotosQuerySchema,
  ListPlaceReviewsQuerySchema,
  MediaUploadSchema,
  PhotoPageSchema,
  PlaceIdParamsSchema,
  ReportReviewBodySchema,
  ReviewIdParamsSchema,
  ReviewPageSchema,
  ReviewSchema,
  UpdateReviewBodySchema,
  UploadIdParamsSchema,
} from './schemas.js';
import { ReviewsService } from './service.js';

function mapMediaTicketValidationError(
  validationError: Error & { validation?: Array<{ instancePath?: string; keyword?: string }> },
  rawBody: unknown,
): never {
  const bodyObj = (typeof rawBody === 'object' && rawBody !== null ? rawBody : {}) as Record<
    string,
    unknown
  >;
  const errors = validationError.validation ?? [];

  for (const err of errors) {
    if (
      err.instancePath === '/contentType' &&
      typeof bodyObj.contentType === 'string' &&
      bodyObj.contentType.length > 0
    ) {
      throw new AppError(
        'unsupported_media_type',
        415,
        'Content type must be image/jpeg, image/png, or image/webp',
      );
    }
    if (err.instancePath === '/sizeBytes' && err.keyword === 'maximum') {
      throw new AppError(
        'payload_too_large',
        413,
        'File exceeds maximum allowed size of 8388608 bytes',
      );
    }
  }

  throw validationError;
}

export const reviewsRoutes: FastifyPluginAsyncTypebox = async (app) => {
  const service = new ReviewsService({
    pg: app.pg,
    redis: app.redis,
    storage: app.storage,
    cdnBaseUrl: process.env.CDN_BASE_URL ?? 'http://localhost:9000/travelbuddy-media',
    s3Bucket: process.env.S3_BUCKET ?? 'travelbuddy-media',
  });

  // §2.10: All review and media responses use Cache-Control: no-store
  app.addHook('onSend', async (_request, reply) => {
    if (!reply.hasHeader('cache-control')) {
      reply.header('cache-control', 'no-store');
    }
  });

  const optionalAuthenticate = async (request: FastifyRequest): Promise<void> => {
    if (!request.headers.authorization) return;
    try {
      const payload = await request.jwtVerify<{ sub: string }>();
      request.user = { id: payload.sub };
    } catch {
      // Public route: treat invalid/expired optional token as anonymous
    }
  };

  const defaultRateLimit = app.rateLimit({
    max: (req) => (req.user ? 120 : 60),
    timeWindow: '1 minute',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    enableDraftSpec: true,
    errorResponseBuilder: (_req, context) =>
      new AppError('rate_limited', 429, `Rate limit exceeded, retry in ${context.after}`),
  });

  const mediaTicketRateLimit = app.rateLimit({
    max: 20,
    timeWindow: '1 hour',
    keyGenerator: (req) => req.user?.id ?? req.ip,
    enableDraftSpec: true,
    errorResponseBuilder: (_req, context) =>
      new AppError('rate_limited', 429, `Media upload ticket limit exceeded, retry in ${context.after}`),
  });

  // FR-088, FR-094, FR-106, AC-018 — List reviews for a place (Public)
  app.get('/v1/places/:placeId/reviews', {
    preHandler: [optionalAuthenticate, defaultRateLimit],
    schema: {
      params: PlaceIdParamsSchema,
      querystring: ListPlaceReviewsQuerySchema,
      response: { 200: ReviewPageSchema },
    },
  }, async (request) => {
    const viewerUserId = request.user?.id ?? null;
    return service.listPlaceReviews(request.params.placeId, viewerUserId, request.query);
  });

  // FR-089 — List curated & ready community photos for a place (Public)
  app.get('/v1/places/:placeId/photos', {
    preHandler: [defaultRateLimit],
    schema: {
      params: PlaceIdParamsSchema,
      querystring: ListPlacePhotosQuerySchema,
      response: { 200: PhotoPageSchema },
    },
  }, async (request) => {
    return service.listPlacePhotos(request.params.placeId, request.query);
  });

  // FR-084..087, FR-092..093, AC-016..018 — Submit a review for a place (User)
  app.post('/v1/places/:placeId/reviews', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: PlaceIdParamsSchema,
      headers: IdempotencyHeaderSchema,
      body: CreateReviewBodySchema,
      response: { 201: ReviewSchema },
    },
  }, async (request, reply) => {
    const idempotencyKey = request.headers['idempotency-key'];
    const review = await service.createReview(
      request.user.id,
      request.params.placeId,
      request.body,
      idempotencyKey,
    );
    return reply.status(201).send(review);
  });

  // FR-090, FR-095, BR-015, AC-016, AC-020 — Edit own review (User, author only)
  app.patch('/v1/reviews/:reviewId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ReviewIdParamsSchema,
      body: UpdateReviewBodySchema,
      response: { 200: ReviewSchema },
    },
  }, async (request) => {
    return service.updateReview(request.user.id, request.params.reviewId, request.body);
  });

  // FR-091, FR-095, BR-015, AC-016, AC-020 — Delete own review (User, author only)
  app.delete('/v1/reviews/:reviewId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ReviewIdParamsSchema,
    },
  }, async (request, reply) => {
    await service.deleteReview(request.user.id, request.params.reviewId);
    return reply.status(204).send();
  });

  // FR-007, FR-088, FR-106 — List caller's own reviews (User)
  app.get('/v1/me/reviews', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      querystring: ListMyReviewsQuerySchema,
      response: { 200: ReviewPageSchema },
    },
  }, async (request) => {
    return service.listMyReviews(request.user.id, request.query);
  });

  // API §4.7 — Report an inappropriate review (User)
  app.post('/v1/reviews/:reviewId/report', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: ReviewIdParamsSchema,
      body: ReportReviewBodySchema,
    },
  }, async (request, reply) => {
    await service.reportReview(request.user.id, request.params.reviewId, request.body);
    return reply.status(202).send();
  });

  // FR-087, FR-105, NFR-008, AC-017 — Request presigned upload ticket (User, 20/hr)
  app.post('/v1/media/uploads', {
    attachValidation: true,
    preHandler: [app.authenticate, mediaTicketRateLimit],
    schema: {
      body: CreateMediaUploadBodySchema,
      response: { 201: CreateMediaUploadResponseSchema },
    },
  }, async (request, reply) => {
    if (request.validationError) {
      mapMediaTicketValidationError(request.validationError, request.body);
    }
    const ticket = await service.createMediaUploadTicket(request.user.id, request.body);
    return reply.status(201).send(ticket);
  });

  // FR-087, FR-105, NFR-008 — Finalize upload & enqueue media worker job (User, owner)
  app.post('/v1/media/uploads/:uploadId/complete', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: UploadIdParamsSchema,
      response: { 202: MediaUploadSchema },
    },
  }, async (request, reply) => {
    const upload = await service.completeMediaUpload(request.user.id, request.params.uploadId);
    return reply.status(202).send(upload);
  });

  // FR-087, FR-105 — Poll media upload status (User, owner)
  app.get('/v1/media/uploads/:uploadId', {
    preHandler: [app.authenticate, defaultRateLimit],
    schema: {
      params: UploadIdParamsSchema,
      response: { 200: MediaUploadSchema },
    },
  }, async (request) => {
    return service.getMediaUpload(request.user.id, request.params.uploadId);
  });
};
