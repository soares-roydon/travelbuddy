import sharp from 'sharp';
import {
  MAX_IMAGE_HEIGHT,
  MAX_IMAGE_PIXELS,
  MAX_IMAGE_WIDTH,
} from '../domain/limits.js';
import {
  inspectWebpMetadataChunks,
  stripWebpMetadataChunks,
} from '../domain/metadata-strip.js';
import {
  CorruptImageError,
  type ImageTranscoder,
  type PlannedVariant,
  type TranscodedVariant,
} from '../domain/types.js';

export interface SharpTranscoderOptions {
  webpQuality?: number;
  libvipsConcurrency?: number;
}

/**
 * In-process libvips (sharp) transcoder with zero temp files (FR-087, FR-105, NFR-008).
 * Applies EXIF orientation, strips all metadata/GPS, enforces 8000x8000 / 40 MP limits,
 * and encodes WebP variants without upscaling.
 */
export class SharpImageTranscoder implements ImageTranscoder {
  private readonly webpQuality: number;

  constructor(options: SharpTranscoderOptions = {}) {
    this.webpQuality = options.webpQuality ?? 82;
    sharp.concurrency(options.libvipsConcurrency ?? 1);
  }

  async transcodeVariants(input: {
    buffer: Buffer;
    plannedVariants: PlannedVariant[];
  }): Promise<TranscodedVariant[]> {
    const { buffer, plannedVariants } = input;

    let metadata: sharp.Metadata;
    try {
      metadata = await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_PIXELS,
        failOn: 'error',
      }).metadata();
    } catch (err) {
      throw new CorruptImageError(
        `Failed to read image metadata: ${(err as Error).message}`,
      );
    }

    const rawWidth = metadata.width ?? 0;
    const rawHeight = metadata.height ?? 0;
    if (
      rawWidth <= 0 ||
      rawHeight <= 0 ||
      rawWidth > MAX_IMAGE_WIDTH ||
      rawHeight > MAX_IMAGE_HEIGHT ||
      rawWidth * rawHeight > MAX_IMAGE_PIXELS
    ) {
      throw new CorruptImageError(
        `Image dimensions ${rawWidth}x${rawHeight} violate decode limits`,
      );
    }

    let orientedBuffer: Buffer;
    try {
      // .rotate() applies EXIF orientation; sharp strips EXIF/GPS/XMP/ICC by default.
      // Materializing raw/decoded pixels once guarantees corrupt bitstreams fail here.
      orientedBuffer = await sharp(buffer, {
        limitInputPixels: MAX_IMAGE_PIXELS,
        failOn: 'error',
      })
        .rotate()
        .png({ compressionLevel: 0 })
        .toBuffer();
    } catch (err) {
      throw new CorruptImageError(
        `Corrupt image pixel stream: ${(err as Error).message}`,
      );
    }

    const results: TranscodedVariant[] = [];
    for (const variant of plannedVariants) {
      try {
        const resizeOptions: sharp.ResizeOptions =
          variant.fit === 'cover'
            ? {
                width: variant.width,
                height: variant.height,
                fit: 'cover',
                position: 'centre',
                withoutEnlargement: true,
              }
            : {
                width: variant.width,
                height: variant.height,
                fit: 'inside',
                withoutEnlargement: true,
              };

        const { data, info } = await sharp(orientedBuffer, {
          limitInputPixels: MAX_IMAGE_PIXELS,
          failOn: 'error',
        })
          .resize(resizeOptions)
          .webp({ quality: this.webpQuality })
          .toBuffer({ resolveWithObject: true });

        const cleanBuffer =
          inspectWebpMetadataChunks(data).length > 0
            ? stripWebpMetadataChunks(data)
            : data;

        results.push({
          name: variant.name,
          key: variant.key,
          width: info.width,
          height: info.height,
          bytes: cleanBuffer.byteLength,
          buffer: cleanBuffer,
        });
      } catch (err) {
        if (err instanceof CorruptImageError) throw err;
        throw new CorruptImageError(
          `Failed to encode WebP variant ${variant.name}: ${(err as Error).message}`,
        );
      }
    }

    return results;
  }
}
