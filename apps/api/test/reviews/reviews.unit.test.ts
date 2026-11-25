import { describe, expect, it } from 'vitest';
import {
  buildAvatarUrl,
  buildAvatarUrls,
  buildPhotoUrls,
  decodeCursor,
  encodeCursor,
  MAX_PROFILE_IMAGE_BYTES,
  MAX_REVIEW_PHOTO_BYTES,
  validateMediaTicketRequest,
  validateReviewPhotoPatch,
} from '../../src/modules/reviews/helpers.js';
import { AppError } from '../../src/shared/app-error.js';

describe('Reviews pure helpers (FR-087..090, FR-105, NFR-008)', () => {
  describe('cursor encoding/decoding', () => {
    it('round-trips a valid cursor payload', () => {
      const payload = {
        createdAt: '2026-11-25T12:00:00.123456Z',
        id: '019363c0-0000-7000-8000-000000000001',
        rating: 5,
      };
      const encoded = encodeCursor(payload);
      const decoded = decodeCursor(
        encoded,
        (v): v is typeof payload =>
          typeof v === 'object' &&
          v !== null &&
          typeof (v as Record<string, unknown>).createdAt === 'string' &&
          typeof (v as Record<string, unknown>).id === 'string' &&
          typeof (v as Record<string, unknown>).rating === 'number',
      );
      expect(decoded).toEqual(payload);
    });

    it('throws 400 validation_failed for malformed cursors', () => {
      expect(() =>
        decodeCursor('not-valid-json', (v): v is { id: string } => typeof v === 'object' && v !== null),
      ).toThrowError(AppError);

      try {
        decodeCursor('e30', (v): v is { id: string } => typeof (v as any)?.id === 'string');
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe('validation_failed');
        expect((err as AppError).statusCode).toBe(400);
      }
    });
  });

  describe('CDN URL builders (FR-105, FR-106)', () => {
    const uploadId = '019363c0-0000-7000-8000-000000000002';

    it('returns null avatarUrl unless upload is ready', () => {
      expect(buildAvatarUrl('http://cdn.local/', null, null)).toBeNull();
      expect(buildAvatarUrl('http://cdn.local/', uploadId, 'pending_upload')).toBeNull();
      expect(buildAvatarUrl('http://cdn.local/', uploadId, 'processing')).toBeNull();
      expect(buildAvatarUrl('http://cdn.local/', uploadId, 'rejected')).toBeNull();
    });

    it('builds avatarUrl from medium variant when ready', () => {
      expect(buildAvatarUrl('http://cdn.local/', uploadId, 'ready')).toBe(
        `http://cdn.local/avatars/${uploadId}/medium.webp`,
      );
      expect(
        buildAvatarUrl('http://cdn.local', uploadId, 'ready', [
          { name: 'medium', s3Key: `custom/${uploadId}/m.webp` },
        ]),
      ).toBe(`http://cdn.local/custom/${uploadId}/m.webp`);
    });

    it('builds avatarUrls and photoUrls from variants or convention', () => {
      expect(buildAvatarUrls('http://cdn.local/', uploadId)).toEqual({
        thumb: `http://cdn.local/avatars/${uploadId}/thumb.webp`,
        medium: `http://cdn.local/avatars/${uploadId}/medium.webp`,
      });
      expect(buildPhotoUrls('http://cdn.local/', uploadId)).toEqual({
        thumb: `http://cdn.local/photos/${uploadId}/thumb.webp`,
        medium: `http://cdn.local/photos/${uploadId}/medium.webp`,
        large: `http://cdn.local/photos/${uploadId}/large.webp`,
      });
    });
  });

  describe('validateMediaTicketRequest (NFR-008)', () => {
    it('accepts valid content types within purpose byte limits', () => {
      expect(() =>
        validateMediaTicketRequest('image/jpeg', MAX_REVIEW_PHOTO_BYTES, 'review_photo'),
      ).not.toThrow();
      expect(() =>
        validateMediaTicketRequest('image/png', MAX_PROFILE_IMAGE_BYTES, 'profile_image'),
      ).not.toThrow();
      expect(() =>
        validateMediaTicketRequest('image/webp', 1024, 'review_photo'),
      ).not.toThrow();
    });

    it('throws 415 unsupported_media_type for non-image MIME types', () => {
      expect(() => validateMediaTicketRequest('image/gif', 1024, 'review_photo')).toThrowError(
        expect.objectContaining({ code: 'unsupported_media_type', statusCode: 415 }),
      );
    });

    it('throws 413 payload_too_large when exceeding purpose limits', () => {
      expect(() =>
        validateMediaTicketRequest('image/jpeg', MAX_PROFILE_IMAGE_BYTES + 1, 'profile_image'),
      ).toThrowError(expect.objectContaining({ code: 'payload_too_large', statusCode: 413 }));

      expect(() =>
        validateMediaTicketRequest('image/jpeg', MAX_REVIEW_PHOTO_BYTES + 1, 'review_photo'),
      ).toThrowError(expect.objectContaining({ code: 'payload_too_large', statusCode: 413 }));
    });
  });

  describe('validateReviewPhotoPatch (FR-090)', () => {
    it('allows replacing photos up to 5 total', () => {
      expect(() =>
        validateReviewPhotoPatch(
          ['u1', 'u2', 'u3', 'u4', 'u5'],
          ['u1', 'u2'],
          ['u6', 'u7'],
        ),
      ).not.toThrow();
    });

    it('throws 422 photo_limit_exceeded when final count exceeds 5', () => {
      expect(() =>
        validateReviewPhotoPatch(['u1', 'u2', 'u3', 'u4'], [], ['u5', 'u6']),
      ).toThrowError(expect.objectContaining({ code: 'photo_limit_exceeded', statusCode: 422 }));
    });

    it('throws 422 invalid_upload on duplicates or already-attached uploads', () => {
      expect(() =>
        validateReviewPhotoPatch(['u1'], [], ['u2', 'u2']),
      ).toThrowError(expect.objectContaining({ code: 'invalid_upload', statusCode: 422 }));

      expect(() =>
        validateReviewPhotoPatch(['u1'], [], ['u1']),
      ).toThrowError(expect.objectContaining({ code: 'invalid_upload', statusCode: 422 }));
    });
  });
});
