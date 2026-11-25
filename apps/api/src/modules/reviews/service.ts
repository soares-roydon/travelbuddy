import type { MediaUpload, Photo, Review } from '@travelbuddy/contracts';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { StorageClient } from '../../plugins/storage.js';
import { AppError } from '../../shared/app-error.js';
import {
  buildAvatarUrl,
  buildAvatarUrls,
  buildPhotoUrls,
  decodeCursor,
  encodeCursor,
  IDEMPOTENCY_TTL_SECONDS,
  MAX_REVIEW_PHOTOS,
  PRESIGNED_PUT_TTL_SECONDS,
  validateMediaTicketRequest,
  validateReviewPhotoPatch,
  type MediaVariantRecord,
} from './helpers.js';
import * as repo from './repo.js';
import type {
  CreateMediaUploadResponse,
  CreateReviewBody,
  ListMyReviewsQuery,
  ListPlacePhotosQuery,
  ListPlaceReviewsQuery,
  ReportReviewBody,
  ReviewSort,
  UpdateReviewBody,
} from './schemas.js';

export interface ReviewsServiceDeps {
  pg: pg.Pool;
  redis: Redis;
  storage: StorageClient;
  cdnBaseUrl: string;
  s3Bucket: string;
}

interface ReviewCursorPayload {
  createdAt: string;
  id: string;
  rating?: number;
}

interface SimpleCursorPayload {
  createdAt: string;
  id: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isSimpleCursor(v: unknown): v is SimpleCursorPayload {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.createdAt === 'string' && typeof o.id === 'string' && UUID_RE.test(o.id);
}

function isReviewCursor(sort: ReviewSort) {
  return (v: unknown): v is ReviewCursorPayload => {
    if (!isSimpleCursor(v)) return false;
    if (sort === 'recent') return true;
    const o = v as unknown as Record<string, unknown>;
    return typeof o.rating === 'number' && Number.isInteger(o.rating);
  };
}

export class ReviewsService {
  private readonly pg: pg.Pool;
  private readonly redis: Redis;
  private readonly storage: StorageClient;
  private readonly cdnBaseUrl: string;
  private readonly s3Bucket: string;

  constructor(deps: ReviewsServiceDeps) {
    this.pg = deps.pg;
    this.redis = deps.redis;
    this.storage = deps.storage;
    this.cdnBaseUrl = deps.cdnBaseUrl;
    this.s3Bucket = deps.s3Bucket;
  }

  private async withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pg.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  private mapPhotoRow(row: repo.ReviewPhotoRow): Photo {
    const variants: MediaVariantRecord[] = [];
    if (row.thumbKey) variants.push({ name: 'thumb', s3Key: row.thumbKey });
    if (row.mediumKey) variants.push({ name: 'medium', s3Key: row.mediumKey });
    if (row.largeKey) variants.push({ name: 'large', s3Key: row.largeKey });

    return {
      id: row.uploadId,
      source: 'community',
      urls: buildPhotoUrls(this.cdnBaseUrl, row.uploadId, variants),
      width: row.width,
      height: row.height,
      credit: null,
      reviewId: row.reviewId,
    };
  }

  private mapReviewRow(
    row: repo.ReviewRow,
    photos: Photo[],
    viewerUserId: string | null,
  ): Review {
    const avatarVariants: MediaVariantRecord[] = row.authorAvatarMediumKey
      ? [{ name: 'medium', s3Key: row.authorAvatarMediumKey }]
      : [];

    return {
      id: row.id,
      placeId: row.placeId,
      author: {
        id: row.userId,
        username: row.authorUsername,
        displayName: row.authorDisplayName,
        avatarUrl: buildAvatarUrl(
          this.cdnBaseUrl,
          row.authorAvatarUploadId,
          row.authorAvatarStatus,
          avatarVariants,
        ),
      },
      rating: row.rating,
      body: row.body,
      photos,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      isMine: viewerUserId !== null && row.userId === viewerUserId,
    };
  }

  private mapUploadToDto(
    row: repo.MediaUploadRow,
    variants: MediaVariantRecord[],
    reviewId: string | null,
  ): MediaUpload {
    let photo: Photo | null = null;
    let avatarUrls: { thumb: string; medium: string } | null = null;

    if (row.status === 'ready') {
      if (row.purpose === 'review_photo' && row.width !== null && row.height !== null) {
        photo = {
          id: row.id,
          source: 'community',
          urls: buildPhotoUrls(this.cdnBaseUrl, row.id, variants),
          width: row.width,
          height: row.height,
          credit: null,
          reviewId,
        };
      } else if (row.purpose === 'profile_image') {
        avatarUrls = buildAvatarUrls(this.cdnBaseUrl, row.id, variants);
      }
    }

    return {
      id: row.id,
      purpose: row.purpose,
      status: row.status,
      rejectionReason: row.rejectionReason,
      photo,
      avatarUrls,
    };
  }

  private async hydrateReviews(
    db: repo.DbClient,
    rows: repo.ReviewRow[],
    viewerUserId: string | null,
  ): Promise<Review[]> {
    if (rows.length === 0) return [];
    const photoRows = await repo.listReadyPhotosForReviews(
      db,
      rows.map((r) => r.id),
    );
    const photosByReview = new Map<string, Photo[]>();
    for (const pr of photoRows) {
      const list = photosByReview.get(pr.reviewId) ?? [];
      list.push(this.mapPhotoRow(pr));
      photosByReview.set(pr.reviewId, list);
    }
    return rows.map((r) =>
      this.mapReviewRow(r, photosByReview.get(r.id) ?? [], viewerUserId),
    );
  }

  private async validateUploadsForAttachment(
    client: pg.PoolClient,
    userId: string,
    uploadIds: string[],
  ): Promise<void> {
    if (uploadIds.length === 0) return;
    if (new Set(uploadIds).size !== uploadIds.length) {
      throw new AppError('invalid_upload', 422, 'Duplicate photoUploadIds are not allowed');
    }

    const locked = await repo.lockUploadsForAttachment(client, uploadIds);
    const byId = new Map(locked.map((u) => [u.id, u]));

    for (const uploadId of uploadIds) {
      const upload = byId.get(uploadId);
      if (!upload || upload.userId !== userId) {
        throw new AppError('invalid_upload', 422, 'Upload not found or not owned by caller');
      }
      if (upload.purpose !== 'review_photo') {
        throw new AppError('invalid_upload', 422, 'Upload purpose must be review_photo');
      }
      if (upload.status !== 'processing' && upload.status !== 'ready') {
        throw new AppError(
          'invalid_upload',
          422,
          'Upload must be completed before attaching to a review',
        );
      }
      if (upload.isAttached) {
        throw new AppError('invalid_upload', 422, 'Upload is already attached to a review');
      }
    }
  }

  /**
   * Lists reviews for an active place with sorting and cursor pagination (FR-088, FR-094, FR-106, AC-018).
   */
  async listPlaceReviews(
    placeId: string,
    viewerUserId: string | null,
    query: ListPlaceReviewsQuery,
  ): Promise<{ items: Review[]; nextCursor: string | null }> {
    const active = await repo.isActivePlace(this.pg, placeId);
    if (!active) {
      throw new AppError('not_found', 404, 'Place not found');
    }

    const sort: ReviewSort = query.sort ?? 'recent';
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor, isReviewCursor(sort)) : null;

    const rows = await repo.listPlaceReviews(this.pg, { placeId, sort, limit, cursor });
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items = await this.hydrateReviews(this.pg, pageRows, viewerUserId);

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last
        ? encodeCursor(
            sort === 'recent'
              ? { createdAt: last.cursorTs, id: last.id }
              : { rating: last.rating, createdAt: last.cursorTs, id: last.id },
          )
        : null;

    return { items, nextCursor };
  }

  /**
   * Lists curated and ready community photos for an active place, newest first (FR-089).
   */
  async listPlacePhotos(
    placeId: string,
    query: ListPlacePhotosQuery,
  ): Promise<{ items: Photo[]; nextCursor: string | null }> {
    const active = await repo.isActivePlace(this.pg, placeId);
    if (!active) {
      throw new AppError('not_found', 404, 'Place not found');
    }

    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor, isSimpleCursor) : null;
    const rows = await repo.listPlacePhotos(this.pg, { placeId, limit, cursor });

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const items: Photo[] = pageRows.map((row) => {
      if (row.source === 'curated') {
        return {
          id: row.id,
          source: 'curated',
          urls: {
            thumb: row.thumbUrl ?? '',
            medium: row.mediumUrl ?? '',
            large: row.largeUrl ?? '',
          },
          width: row.width,
          height: row.height,
          credit: row.credit,
          reviewId: null,
        };
      }

      const variants: MediaVariantRecord[] = [];
      if (row.thumbKey) variants.push({ name: 'thumb', s3Key: row.thumbKey });
      if (row.mediumKey) variants.push({ name: 'medium', s3Key: row.mediumKey });
      if (row.largeKey) variants.push({ name: 'large', s3Key: row.largeKey });

      return {
        id: row.id,
        source: 'community',
        urls: buildPhotoUrls(this.cdnBaseUrl, row.id, variants),
        width: row.width,
        height: row.height,
        credit: null,
        reviewId: row.reviewId,
      };
    });

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last ? encodeCursor({ createdAt: last.cursorTs, id: last.id }) : null;

    return { items, nextCursor };
  }

  /**
   * Creates a review for an active place and updates aggregate TravelBuddy ratings (FR-084..087, FR-092..093, AC-016..018).
   */
  async createReview(
    userId: string,
    placeId: string,
    input: CreateReviewBody,
    idempotencyKey?: string,
  ): Promise<Review> {
    const cacheKey = idempotencyKey
      ? `idem:reviews:create:${userId}:${placeId}:${idempotencyKey}`
      : null;

    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as Review;
      }
    }

    const photoUploadIds = input.photoUploadIds ?? [];
    if (photoUploadIds.length > MAX_REVIEW_PHOTOS) {
      throw new AppError(
        'photo_limit_exceeded',
        422,
        `A review cannot have more than ${MAX_REVIEW_PHOTOS} photos`,
      );
    }

    const review = await this.withTransaction(async (client) => {
      const active = await repo.isActivePlace(client, placeId);
      if (!active) {
        throw new AppError('not_found', 404, 'Place not found');
      }

      await this.validateUploadsForAttachment(client, userId, photoUploadIds);

      const reviewId = await repo.insertReview(client, {
        placeId,
        userId,
        rating: input.rating,
        body: input.body ?? null,
      });

      await repo.attachReviewPhotos(client, reviewId, photoUploadIds, 0);
      await repo.recalculatePlaceRating(client, placeId);

      const row = await repo.getReviewRowById(client, reviewId);
      if (!row) {
        throw new AppError('internal_error', 500, 'Failed to load created review');
      }
      const [hydrated] = await this.hydrateReviews(client, [row], userId);
      return hydrated;
    });

    if (cacheKey) {
      await this.redis.set(cacheKey, JSON.stringify(review), 'EX', IDEMPOTENCY_TTL_SECONDS);
    }

    return review;
  }

  /**
   * Updates the caller's review and recalculates place rating if rating changed (FR-090, FR-095, BR-015, AC-016).
   */
  async updateReview(
    userId: string,
    reviewId: string,
    input: UpdateReviewBody,
  ): Promise<Review> {
    return this.withTransaction(async (client) => {
      const meta = await repo.findReviewMetaById(client, reviewId, true);
      if (!meta) {
        throw new AppError('not_found', 404, 'Review not found');
      }
      if (meta.userId !== userId) {
        throw new AppError('forbidden', 403, 'You can only modify your own reviews');
      }

      const removeIds = input.removePhotoIds ?? [];
      const addIds = input.addPhotoUploadIds ?? [];

      const photoState = await repo.getReviewPhotoState(client, reviewId);
      validateReviewPhotoPatch(photoState.activeUploadIds, removeIds, addIds);

      await repo.removeReviewPhotos(client, reviewId, removeIds);
      await this.validateUploadsForAttachment(client, userId, addIds);
      await repo.attachReviewPhotos(client, reviewId, addIds, photoState.maxSortOrder + 1);

      await repo.updateReviewFields(client, {
        reviewId,
        userId,
        rating: input.rating,
        bodyProvided: 'body' in input && input.body !== undefined,
        body: input.body ?? null,
      });

      if (input.rating !== undefined) {
        await repo.recalculatePlaceRating(client, meta.placeId);
      }

      const row = await repo.getReviewRowById(client, reviewId);
      if (!row) {
        throw new AppError('internal_error', 500, 'Failed to load updated review');
      }
      const [hydrated] = await this.hydrateReviews(client, [row], userId);
      return hydrated;
    });
  }

  /**
   * Deletes the caller's review, updates place rating, and performs best-effort S3 photo cleanup (FR-091, FR-095, BR-015, AC-016).
   */
  async deleteReview(userId: string, reviewId: string): Promise<void> {
    const s3Keys = await this.withTransaction(async (client) => {
      const meta = await repo.findReviewMetaById(client, reviewId, true);
      if (!meta) {
        throw new AppError('not_found', 404, 'Review not found');
      }
      if (meta.userId !== userId) {
        throw new AppError('forbidden', 403, 'You can only delete your own reviews');
      }

      const keys = await repo.listReviewPhotoS3Keys(client, reviewId);
      await repo.deleteReviewById(client, reviewId, userId);
      await repo.recalculatePlaceRating(client, meta.placeId);
      return keys;
    });

    if (s3Keys.length > 0) {
      await Promise.allSettled(s3Keys.map((key) => this.storage.deleteObject(key)));
    }
  }

  /**
   * Lists the authenticated user's own reviews newest first (FR-007, FR-088, FR-106).
   */
  async listMyReviews(
    userId: string,
    query: ListMyReviewsQuery,
  ): Promise<{ items: Review[]; nextCursor: string | null }> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor, isSimpleCursor) : null;

    const rows = await repo.listMyReviews(this.pg, { userId, limit, cursor });
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const items = await this.hydrateReviews(this.pg, pageRows, userId);

    const last = pageRows[pageRows.length - 1];
    const nextCursor =
      hasMore && last ? encodeCursor({ createdAt: last.cursorTs, id: last.id }) : null;

    return { items, nextCursor };
  }

  /**
   * Submits a content report against an existing review (API §4.7).
   */
  async reportReview(
    userId: string,
    reviewId: string,
    input: ReportReviewBody,
  ): Promise<void> {
    const meta = await repo.findReviewMetaById(this.pg, reviewId);
    if (!meta) {
      throw new AppError('not_found', 404, 'Review not found');
    }

    await repo.insertReport(this.pg, {
      reviewId,
      reporterId: userId,
      reason: input.reason,
      details: input.details ?? null,
    });
  }

  /**
   * Creates a pending media upload record and a presigned PUT URL valid for 10 minutes (FR-087, FR-105, NFR-008, AC-017).
   */
  async createMediaUploadTicket(
    userId: string,
    input: { contentType: string; sizeBytes: number; purpose: 'review_photo' | 'profile_image' },
  ): Promise<CreateMediaUploadResponse> {
    validateMediaTicketRequest(input.contentType, input.sizeBytes, input.purpose);

    const row = await repo.insertMediaUpload(this.pg, {
      userId,
      purpose: input.purpose,
      contentType: input.contentType as 'image/jpeg' | 'image/png' | 'image/webp',
      sizeBytes: input.sizeBytes,
    });

    const put = await this.storage.generatePresignedPut(
      row.s3RawKey,
      row.contentType,
      row.sizeBytes,
      PRESIGNED_PUT_TTL_SECONDS,
    );
    const expiresAt = new Date(Date.now() + PRESIGNED_PUT_TTL_SECONDS * 1000).toISOString();

    return {
      upload: this.mapUploadToDto(row, [], null),
      put: {
        url: put.url,
        headers: put.headers,
        expiresAt,
      },
    };
  }

  /**
   * Verifies the raw object exists in storage, marks the upload processing, and enqueues a media job idempotently (FR-087, FR-105, NFR-008).
   */
  async completeMediaUpload(userId: string, uploadId: string): Promise<MediaUpload> {
    const existing = await repo.getMediaUploadForUser(this.pg, uploadId, userId);
    if (!existing) {
      throw new AppError('not_found', 404, 'Upload not found');
    }

    if (existing.upload.status !== 'pending_upload') {
      return this.mapUploadToDto(existing.upload, existing.variants, existing.reviewId);
    }

    const head = await this.storage.headObject(existing.upload.s3RawKey);
    if (!head) {
      throw new AppError(
        'upload_not_found_in_storage',
        409,
        'Uploaded object not found in storage',
      );
    }

    const transitioned = await repo.transitionUploadToProcessing(this.pg, uploadId, userId);
    if (!transitioned) {
      return this.getMediaUpload(userId, uploadId);
    }

    const jobPayload = {
      uploadId: transitioned.id,
      purpose: transitioned.purpose,
      bucket: this.s3Bucket,
      rawKey: transitioned.s3RawKey,
      declaredContentType: transitioned.contentType,
      declaredSizeBytes: transitioned.sizeBytes,
      attempt: 1,
    };
    await this.redis.xadd('media:jobs', '*', 'payload', JSON.stringify(jobPayload));

    return this.mapUploadToDto(transitioned, [], null);
  }

  /**
   * Returns the caller's media upload status and ready photo/avatar URLs (FR-087, FR-105).
   */
  async getMediaUpload(userId: string, uploadId: string): Promise<MediaUpload> {
    const found = await repo.getMediaUploadForUser(this.pg, uploadId, userId);
    if (!found) {
      throw new AppError('not_found', 404, 'Upload not found');
    }
    return this.mapUploadToDto(found.upload, found.variants, found.reviewId);
  }
}
