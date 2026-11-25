import type { MediaPurpose } from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';

export const MAX_REVIEW_PHOTOS = 5;
export const MAX_REVIEW_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB
export const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const PRESIGNED_PUT_TTL_SECONDS = 600; // 10 minutes
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60; // 24 hours

export const ALLOWED_MEDIA_CONTENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export interface MediaVariantRecord {
  name: 'thumb' | 'medium' | 'large';
  s3Key: string;
}

/**
 * Encodes a cursor payload into an opaque base64url string (API §2.6).
 */
export function encodeCursor(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
}

/**
 * Decodes and validates an opaque base64url pagination cursor.
 * Throws 400 validation_failed if the cursor is malformed.
 */
export function decodeCursor<T>(
  cursor: string,
  validate: (value: unknown) => value is T,
): T {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf-8');
    const parsed: unknown = JSON.parse(raw);
    if (!validate(parsed)) {
      throw new Error('Cursor failed structural validation');
    }
    return parsed;
  } catch {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor', {
      errors: [{ path: '/cursor', message: 'Invalid pagination cursor' }],
    });
  }
}

export function buildCdnUrl(cdnBaseUrl: string, key: string): string {
  const base = cdnBaseUrl.replace(/\/+$/, '');
  const cleanKey = key.replace(/^\/+/, '');
  return `${base}/${cleanKey}`;
}

/**
 * Returns the public CDN avatar URL when the referenced upload is ready; otherwise null.
 */
export function buildAvatarUrl(
  cdnBaseUrl: string,
  avatarUploadId: string | null,
  avatarStatus: string | null,
  variants: MediaVariantRecord[] = [],
): string | null {
  if (!avatarUploadId || avatarStatus !== 'ready') {
    return null;
  }
  const medium = variants.find((v) => v.name === 'medium');
  const key = medium?.s3Key ?? `avatars/${avatarUploadId}/medium.webp`;
  return buildCdnUrl(cdnBaseUrl, key);
}

/**
 * Builds thumb and medium CDN URLs for a ready profile_image upload (API §6.3).
 */
export function buildAvatarUrls(
  cdnBaseUrl: string,
  uploadId: string,
  variants: MediaVariantRecord[] = [],
): { thumb: string; medium: string } {
  const byName = new Map(variants.map((v) => [v.name, v.s3Key]));
  return {
    thumb: buildCdnUrl(cdnBaseUrl, byName.get('thumb') ?? `avatars/${uploadId}/thumb.webp`),
    medium: buildCdnUrl(cdnBaseUrl, byName.get('medium') ?? `avatars/${uploadId}/medium.webp`),
  };
}

/**
 * Builds thumb, medium, and large CDN URLs for a ready review_photo upload (API §6.3).
 */
export function buildPhotoUrls(
  cdnBaseUrl: string,
  uploadId: string,
  variants: MediaVariantRecord[] = [],
): { thumb: string; medium: string; large: string } {
  const byName = new Map(variants.map((v) => [v.name, v.s3Key]));
  return {
    thumb: buildCdnUrl(cdnBaseUrl, byName.get('thumb') ?? `photos/${uploadId}/thumb.webp`),
    medium: buildCdnUrl(cdnBaseUrl, byName.get('medium') ?? `photos/${uploadId}/medium.webp`),
    large: buildCdnUrl(cdnBaseUrl, byName.get('large') ?? `photos/${uploadId}/large.webp`),
  };
}

/**
 * Enforces content-type and purpose-specific byte limits for media upload tickets (API §4.8, NFR-008).
 */
export function validateMediaTicketRequest(
  contentType: string,
  sizeBytes: number,
  purpose: MediaPurpose,
): void {
  if (!ALLOWED_MEDIA_CONTENT_TYPES.has(contentType)) {
    throw new AppError(
      'unsupported_media_type',
      415,
      'Content type must be image/jpeg, image/png, or image/webp',
    );
  }
  const maxBytes = purpose === 'profile_image' ? MAX_PROFILE_IMAGE_BYTES : MAX_REVIEW_PHOTO_BYTES;
  if (sizeBytes > maxBytes) {
    throw new AppError(
      'payload_too_large',
      413,
      `File exceeds maximum allowed size of ${maxBytes} bytes for ${purpose}`,
    );
  }
}

/**
 * Validates photo additions and removals for PATCH /v1/reviews/:reviewId (API §4.7).
 */
export function validateReviewPhotoPatch(
  existingActiveUploadIds: string[],
  removePhotoIds: string[],
  addPhotoUploadIds: string[],
): void {
  if (new Set(addPhotoUploadIds).size !== addPhotoUploadIds.length) {
    throw new AppError('invalid_upload', 422, 'Duplicate upload IDs in addPhotoUploadIds');
  }
  const removeSet = new Set(removePhotoIds);
  const remaining = existingActiveUploadIds.filter((id) => !removeSet.has(id));
  const remainingSet = new Set(remaining);

  for (const uploadId of addPhotoUploadIds) {
    if (remainingSet.has(uploadId)) {
      throw new AppError('invalid_upload', 422, 'Upload is already attached to this review');
    }
  }

  if (remaining.length + addPhotoUploadIds.length > MAX_REVIEW_PHOTOS) {
    throw new AppError(
      'photo_limit_exceeded',
      422,
      `A review cannot have more than ${MAX_REVIEW_PHOTOS} photos`,
    );
  }
}
