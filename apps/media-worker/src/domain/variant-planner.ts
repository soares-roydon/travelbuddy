import type { MediaPurpose } from '@travelbuddy/contracts';
import { PROFILE_IMAGE_TARGETS, REVIEW_PHOTO_TARGETS } from './limits.js';
import type { PlannedVariant } from './types.js';

/**
 * Computes WebP variant keys and target dimensions without upscaling (API §6.2).
 */
export function planVariants(
  uploadId: string,
  purpose: MediaPurpose,
  width: number,
  height: number,
): PlannedVariant[] {
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid oriented dimensions ${width}x${height}`);
  }

  if (purpose === 'profile_image') {
    const cropSide = Math.min(width, height);
    const thumbSide = Math.min(PROFILE_IMAGE_TARGETS.thumbSize, cropSide);
    const mediumSide = Math.min(PROFILE_IMAGE_TARGETS.mediumSize, cropSide);

    return [
      {
        name: 'thumb',
        key: `avatars/${uploadId}/thumb.webp`,
        width: thumbSide,
        height: thumbSide,
        fit: 'cover',
      },
      {
        name: 'medium',
        key: `avatars/${uploadId}/medium.webp`,
        width: mediumSide,
        height: mediumSide,
        fit: 'cover',
      },
    ];
  }

  const scaleByWidth = (targetWidth: number) => {
    const w = Math.min(targetWidth, width);
    const h = Math.max(1, Math.round(height * (w / width)));
    return { width: w, height: h };
  };

  const scaleByLongestSide = (maxSide: number) => {
    const longest = Math.max(width, height);
    if (longest <= maxSide) {
      return { width, height };
    }
    const ratio = maxSide / longest;
    return {
      width: Math.max(1, Math.round(width * ratio)),
      height: Math.max(1, Math.round(height * ratio)),
    };
  };

  const thumb = scaleByWidth(REVIEW_PHOTO_TARGETS.thumbWidth);
  const medium = scaleByWidth(REVIEW_PHOTO_TARGETS.mediumWidth);
  const large = scaleByLongestSide(REVIEW_PHOTO_TARGETS.largeLongestSide);

  return [
    {
      name: 'thumb',
      key: `photos/${uploadId}/thumb.webp`,
      width: thumb.width,
      height: thumb.height,
      fit: 'inside',
    },
    {
      name: 'medium',
      key: `photos/${uploadId}/medium.webp`,
      width: medium.width,
      height: medium.height,
      fit: 'inside',
    },
    {
      name: 'large',
      key: `photos/${uploadId}/large.webp`,
      width: large.width,
      height: large.height,
      fit: 'inside',
    },
  ];
}
