import type { MediaPurpose } from '@travelbuddy/contracts';

export const MAX_REVIEW_PHOTO_BYTES = 8 * 1024 * 1024; // 8 MB (API §6.2, NFR-008)
export const MAX_PROFILE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB (API §6.2, NFR-008)

export const MAX_IMAGE_WIDTH = 8000;
export const MAX_IMAGE_HEIGHT = 8000;
export const MAX_IMAGE_PIXELS = 40_000_000; // 40 MP (API §6.2)

export const REVIEW_PHOTO_TARGETS = {
  thumbWidth: 320,
  mediumWidth: 960,
  largeLongestSide: 1920,
} as const;

export const PROFILE_IMAGE_TARGETS = {
  thumbSize: 64,
  mediumSize: 256,
} as const;

export function getMaxBytesForPurpose(purpose: MediaPurpose): number {
  return purpose === 'profile_image' ? MAX_PROFILE_IMAGE_BYTES : MAX_REVIEW_PHOTO_BYTES;
}

export type ByteSizeValidationResult =
  | { ok: true }
  | { ok: false; reason: 'too_large' | 'corrupt'; detail: string };

/**
 * Pure byte-length validation against purpose limits (FR-087, FR-105, NFR-008).
 */
export function validateByteSize(
  actualBytes: number,
  purpose: MediaPurpose,
): ByteSizeValidationResult {
  if (!Number.isInteger(actualBytes) || actualBytes <= 0) {
    return {
      ok: false,
      reason: 'corrupt',
      detail: 'Image payload is empty or invalid size',
    };
  }

  const maxBytes = getMaxBytesForPurpose(purpose);
  if (actualBytes > maxBytes) {
    return {
      ok: false,
      reason: 'too_large',
      detail: `Image size ${actualBytes} bytes exceeds maximum ${maxBytes} bytes for ${purpose}`,
    };
  }

  return { ok: true };
}
