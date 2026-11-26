import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { SharpImageTranscoder } from '../src/adapters/image-transcoder.js';
import { inspectImage } from '../src/domain/image-inspector.js';
import { inspectWebpMetadataChunks } from '../src/domain/metadata-strip.js';
import { CorruptImageError } from '../src/domain/types.js';
import { planVariants } from '../src/domain/variant-planner.js';

describe('SharpImageTranscoder (FR-087, FR-105, NFR-008, AC-017)', () => {
  const transcoder = new SharpImageTranscoder({ webpQuality: 80, libvipsConcurrency: 1 });
  const uploadId = '019363c0-0000-7000-8000-000000000099';

  it('applies EXIF orientation, strips all EXIF/GPS metadata, and produces review_photo WebP variants without upscaling', async () => {
    // Create a 1200x600 JPEG with EXIF Orientation 6 (90° CW -> oriented 600x1200) and GPS tags
    const inputJpeg = await sharp({
      create: {
        width: 1200,
        height: 600,
        channels: 3,
        background: { r: 22, g: 130, b: 200 },
      },
    })
      .jpeg()
      .withMetadata({
        orientation: 6,
        exif: {
          IFD0: {
            Make: 'TravelCam',
          },
          IFD3: {
            GPSLatitudeRef: 'N',
            GPSLatitude: '15/1 29/1 27/1',
            GPSLongitudeRef: 'E',
            GPSLongitude: '73/1 49/1 40/1',
          },
        },
      })
      .toBuffer();

    const inspected = inspectImage(inputJpeg, 'image/jpeg');
    expect(inspected).toMatchObject({
      ok: true,
      image: {
        rawWidth: 1200,
        rawHeight: 600,
        orientation: 6,
        width: 600,
        height: 1200,
      },
    });
    if (!inspected.ok) throw new Error('unreachable');

    const planned = planVariants(
      uploadId,
      'review_photo',
      inspected.image.width,
      inspected.image.height,
    );
    const variants = await transcoder.transcodeVariants({
      buffer: inputJpeg,
      plannedVariants: planned,
    });

    expect(variants.map((v) => v.name)).toEqual(['thumb', 'medium', 'large']);

    // thumb: 320x640, medium: 600x1200 (no upscale from 600), large: 600x1200
    expect(variants[0]).toMatchObject({ width: 320, height: 640 });
    expect(variants[1]).toMatchObject({ width: 600, height: 1200 });
    expect(variants[2]).toMatchObject({ width: 600, height: 1200 });

    for (const variant of variants) {
      expect(inspectWebpMetadataChunks(variant.buffer)).toEqual([]);
      const meta = await sharp(variant.buffer).metadata();
      expect(meta.format).toBe('webp');
      expect(meta.exif).toBeUndefined();
      expect(meta.icc).toBeUndefined();
      expect(meta.xmp).toBeUndefined();
      expect(meta.iptc).toBeUndefined();
    }
  });

  it('produces center-cropped 64x64 and 256x256 square WebP variants for profile_image', async () => {
    const inputPng = await sharp({
      create: {
        width: 800,
        height: 500,
        channels: 4,
        background: { r: 240, g: 120, b: 50, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const planned = planVariants(uploadId, 'profile_image', 800, 500);
    const variants = await transcoder.transcodeVariants({
      buffer: inputPng,
      plannedVariants: planned,
    });

    expect(variants).toHaveLength(2);
    expect(variants[0]).toMatchObject({
      name: 'thumb',
      key: `avatars/${uploadId}/thumb.webp`,
      width: 64,
      height: 64,
    });
    expect(variants[1]).toMatchObject({
      name: 'medium',
      key: `avatars/${uploadId}/medium.webp`,
      width: 256,
      height: 256,
    });
  });

  it('throws CorruptImageError for truncated/corrupt pixel payloads', async () => {
    const validPng = await sharp({
      create: {
        width: 100,
        height: 100,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .png()
      .toBuffer();

    const truncated = validPng.subarray(0, 45);
    const planned = planVariants(uploadId, 'profile_image', 100, 100);

    await expect(
      transcoder.transcodeVariants({ buffer: truncated, plannedVariants: planned }),
    ).rejects.toBeInstanceOf(CorruptImageError);
  });
});
