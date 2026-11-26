import { describe, expect, it } from 'vitest';
import { inspectImage } from '../src/domain/image-inspector.js';
import {
  MAX_PROFILE_IMAGE_BYTES,
  MAX_REVIEW_PHOTO_BYTES,
  validateByteSize,
} from '../src/domain/limits.js';
import { detectImageContentType, validateMagicBytes } from '../src/domain/magic-bytes.js';
import {
  inspectWebpMetadataChunks,
  stripWebpMetadataChunks,
} from '../src/domain/metadata-strip.js';
import {
  CompositeSafetyScanner,
  DefaultSafetyScanner,
  type SafetyScanner,
} from '../src/domain/safety-scanner.js';

function makePngHeader(width: number, height: number, exifOrientation?: number): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(4 + 4 + 13 + 4);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(width, 8);
  ihdr.writeUInt32BE(height, 12);
  ihdr[16] = 8; // bit depth
  ihdr[17] = 2; // RGB

  const chunks: Buffer[] = [sig, ihdr];

  if (exifOrientation !== undefined) {
    const tiff = makeTiffOrientation(exifOrientation, 'II');
    const exifChunk = Buffer.alloc(4 + 4 + tiff.length + 4);
    exifChunk.writeUInt32BE(tiff.length, 0);
    exifChunk.write('eXIf', 4, 'ascii');
    tiff.copy(exifChunk, 8);
    chunks.push(exifChunk);
  }

  const iend = Buffer.alloc(12);
  iend.writeUInt32BE(0, 0);
  iend.write('IEND', 4, 'ascii');
  chunks.push(iend);

  return Buffer.concat(chunks);
}

function makeTiffOrientation(orientation: number, endian: 'II' | 'MM'): Buffer {
  const buf = Buffer.alloc(26);
  const le = endian === 'II';
  buf.write(endian, 0, 'ascii');
  if (le) {
    buf.writeUInt16LE(42, 2);
    buf.writeUInt32LE(8, 4); // IFD0 offset
    buf.writeUInt16LE(1, 8); // 1 entry
    buf.writeUInt16LE(0x0112, 10); // Orientation tag
    buf.writeUInt16LE(3, 12); // SHORT
    buf.writeUInt32LE(1, 14); // count
    buf.writeUInt16LE(orientation, 18); // value
  } else {
    buf.writeUInt16BE(42, 2);
    buf.writeUInt32BE(8, 4);
    buf.writeUInt16BE(1, 8);
    buf.writeUInt16BE(0x0112, 10);
    buf.writeUInt16BE(3, 12);
    buf.writeUInt32BE(1, 14);
    buf.writeUInt16BE(orientation, 18);
  }
  return buf;
}

function makeJpegHeader(
  width: number,
  height: number,
  exifOrientation?: number,
  endian: 'II' | 'MM' = 'MM',
): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])];

  if (exifOrientation !== undefined) {
    const tiff = makeTiffOrientation(exifOrientation, endian);
    const app1Payload = Buffer.concat([Buffer.from('Exif\0\0', 'ascii'), tiff]);
    const app1Header = Buffer.alloc(4);
    app1Header[0] = 0xff;
    app1Header[1] = 0xe1;
    app1Header.writeUInt16BE(app1Payload.length + 2, 2);
    parts.push(app1Header, app1Payload);
  }

  const sof0 = Buffer.alloc(11);
  sof0[0] = 0xff;
  sof0[1] = 0xc0;
  sof0.writeUInt16BE(9, 2);
  sof0[4] = 8; // precision
  sof0.writeUInt16BE(height, 5);
  sof0.writeUInt16BE(width, 7);
  sof0[9] = 3;
  parts.push(sof0, Buffer.from([0xff, 0xd9]));

  return Buffer.concat(parts);
}

function makeRiffChunk(fourcc: string, payload: Buffer): Buffer {
  const pad = payload.length & 1;
  const chunk = Buffer.alloc(8 + payload.length + pad);
  chunk.write(fourcc, 0, 'ascii');
  chunk.writeUInt32LE(payload.length, 4);
  payload.copy(chunk, 8);
  return chunk;
}

function makeWebpVp8x(
  width: number,
  height: number,
  options: { exifOrientation?: number; includeXmp?: boolean; includeIccp?: boolean } = {},
): Buffer {
  const chunks: Buffer[] = [];

  const vp8x = Buffer.alloc(10);
  let flags = 0;
  if (options.includeIccp) flags |= 0x20;
  if (options.exifOrientation !== undefined) flags |= 0x08;
  if (options.includeXmp) flags |= 0x04;
  vp8x[0] = flags;
  const wMinus1 = width - 1;
  const hMinus1 = height - 1;
  vp8x[4] = wMinus1 & 0xff;
  vp8x[5] = (wMinus1 >> 8) & 0xff;
  vp8x[6] = (wMinus1 >> 16) & 0xff;
  vp8x[7] = hMinus1 & 0xff;
  vp8x[8] = (hMinus1 >> 8) & 0xff;
  vp8x[9] = (hMinus1 >> 16) & 0xff;
  chunks.push(makeRiffChunk('VP8X', vp8x));

  if (options.includeIccp) {
    chunks.push(makeRiffChunk('ICCP', Buffer.from([1, 2, 3, 4])));
  }

  // Minimal VP8 frame header
  const vp8 = Buffer.alloc(10);
  vp8[3] = 0x9d;
  vp8[4] = 0x01;
  vp8[5] = 0x2a;
  vp8.writeUInt16LE(width & 0x3fff, 6);
  vp8.writeUInt16LE(height & 0x3fff, 8);
  chunks.push(makeRiffChunk('VP8 ', vp8));

  if (options.exifOrientation !== undefined) {
    chunks.push(makeRiffChunk('EXIF', makeTiffOrientation(options.exifOrientation, 'II')));
  }
  if (options.includeXmp) {
    chunks.push(makeRiffChunk('XMP ', Buffer.from('<x:xmpmeta/>', 'utf-8')));
  }

  const body = Buffer.concat(chunks);
  const riffHeader = Buffer.alloc(12);
  riffHeader.write('RIFF', 0, 'ascii');
  riffHeader.writeUInt32LE(4 + body.length, 4);
  riffHeader.write('WEBP', 8, 'ascii');
  return Buffer.concat([riffHeader, body]);
}

describe('Pure media validation rules (FR-087, FR-105, NFR-008, AC-017)', () => {
  describe('byte size checks (too_large / corrupt)', () => {
    it('enforces 8 MB limit for review_photo and 5 MB limit for profile_image', () => {
      expect(validateByteSize(MAX_REVIEW_PHOTO_BYTES, 'review_photo')).toEqual({ ok: true });
      expect(validateByteSize(MAX_REVIEW_PHOTO_BYTES + 1, 'review_photo')).toMatchObject({
        ok: false,
        reason: 'too_large',
      });

      expect(validateByteSize(MAX_PROFILE_IMAGE_BYTES, 'profile_image')).toEqual({ ok: true });
      expect(validateByteSize(MAX_PROFILE_IMAGE_BYTES + 1, 'profile_image')).toMatchObject({
        ok: false,
        reason: 'too_large',
      });
    });

    it('rejects empty or non-positive byte sizes as corrupt', () => {
      expect(validateByteSize(0, 'review_photo')).toMatchObject({ ok: false, reason: 'corrupt' });
      expect(validateByteSize(-5, 'profile_image')).toMatchObject({ ok: false, reason: 'corrupt' });
    });
  });

  describe('magic-byte validation vs declaredContentType (unsupported_type)', () => {
    it('accepts matching JPEG, PNG, and WebP signatures', () => {
      const jpg = makeJpegHeader(100, 100);
      const png = makePngHeader(100, 100);
      const webp = makeWebpVp8x(100, 100);

      expect(detectImageContentType(jpg)).toBe('image/jpeg');
      expect(detectImageContentType(png)).toBe('image/png');
      expect(detectImageContentType(webp)).toBe('image/webp');

      expect(validateMagicBytes(jpg, 'image/jpeg')).toEqual({
        ok: true,
        contentType: 'image/jpeg',
      });
      expect(validateMagicBytes(png, 'image/png')).toEqual({
        ok: true,
        contentType: 'image/png',
      });
      expect(validateMagicBytes(webp, 'image/webp')).toEqual({
        ok: true,
        contentType: 'image/webp',
      });
    });

    it('rejects signature mismatch against declaredContentType and non-image payloads', () => {
      const png = makePngHeader(100, 100);
      expect(validateMagicBytes(png, 'image/jpeg')).toMatchObject({
        ok: false,
        reason: 'unsupported_type',
      });

      const gif = Buffer.from('GIF89a\x01\x00\x01\x00', 'ascii');
      expect(validateMagicBytes(gif, 'image/png')).toMatchObject({
        ok: false,
        reason: 'unsupported_type',
      });

      const html = Buffer.from('<html>not an image</html>', 'utf-8');
      expect(validateMagicBytes(html, 'image/webp')).toMatchObject({
        ok: false,
        reason: 'unsupported_type',
      });
    });
  });

  describe('container parsing, EXIF orientation, and 8000x8000 / 40 MP decode limits (corrupt)', () => {
    it('parses JPEG, PNG, and WebP dimensions and applies EXIF orientation swaps', () => {
      const jpegOrient6 = makeJpegHeader(1600, 900, 6, 'II');
      expect(inspectImage(jpegOrient6, 'image/jpeg')).toEqual({
        ok: true,
        image: {
          contentType: 'image/jpeg',
          rawWidth: 1600,
          rawHeight: 900,
          orientation: 6,
          width: 900,
          height: 1600,
        },
      });

      const jpegOrient3 = makeJpegHeader(1600, 900, 3, 'MM');
      expect(inspectImage(jpegOrient3, 'image/jpeg')).toEqual({
        ok: true,
        image: {
          contentType: 'image/jpeg',
          rawWidth: 1600,
          rawHeight: 900,
          orientation: 3,
          width: 1600,
          height: 900,
        },
      });

      const pngOrient8 = makePngHeader(800, 600, 8);
      expect(inspectImage(pngOrient8, 'image/png')).toEqual({
        ok: true,
        image: {
          contentType: 'image/png',
          rawWidth: 800,
          rawHeight: 600,
          orientation: 8,
          width: 600,
          height: 800,
        },
      });

      const webpOrient5 = makeWebpVp8x(1024, 512, { exifOrientation: 5 });
      expect(inspectImage(webpOrient5, 'image/webp')).toEqual({
        ok: true,
        image: {
          contentType: 'image/webp',
          rawWidth: 1024,
          rawHeight: 512,
          orientation: 5,
          width: 512,
          height: 1024,
        },
      });
    });

    it('rejects images exceeding 8000x8000 dimension cap or 40 MP decompression-bomb cap as corrupt', () => {
      expect(inspectImage(makePngHeader(8001, 100), 'image/png')).toMatchObject({
        ok: false,
        reason: 'corrupt',
      });
      expect(inspectImage(makePngHeader(100, 8001), 'image/png')).toMatchObject({
        ok: false,
        reason: 'corrupt',
      });
      // 8000 x 8000 = 64 MP > 40 MP
      expect(inspectImage(makePngHeader(8000, 8000), 'image/png')).toMatchObject({
        ok: false,
        reason: 'corrupt',
      });
      // 6000 x 6000 = 36 MP <= 40 MP
      expect(inspectImage(makePngHeader(6000, 6000), 'image/png')).toMatchObject({
        ok: true,
      });
    });

    it('rejects 0x0 and truncated/malformed headers as corrupt', () => {
      expect(inspectImage(makePngHeader(0, 100), 'image/png')).toMatchObject({
        ok: false,
        reason: 'corrupt',
      });
      expect(inspectImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), 'image/jpeg')).toMatchObject({
        ok: false,
        reason: 'corrupt',
      });
      expect(inspectImage(Buffer.from('RIFF\x10\x00\x00\x00WEBPbad', 'ascii'), 'image/webp')).toMatchObject({
        ok: false,
        reason: 'corrupt',
      });
    });
  });

  describe('WebP metadata inspection and stripping (FR-105, NFR-008)', () => {
    it('detects and strips EXIF, XMP, and ICCP chunks while keeping VP8/VP8X payload valid', () => {
      const dirty = makeWebpVp8x(640, 480, {
        exifOrientation: 6,
        includeXmp: true,
        includeIccp: true,
      });
      expect(inspectWebpMetadataChunks(dirty)).toEqual(['ICCP', 'EXIF', 'XMP ']);

      const cleaned = stripWebpMetadataChunks(dirty);
      expect(inspectWebpMetadataChunks(cleaned)).toEqual([]);
      expect(inspectImage(cleaned, 'image/webp')).toEqual({
        ok: true,
        image: {
          contentType: 'image/webp',
          rawWidth: 640,
          rawHeight: 480,
          orientation: 1,
          width: 640,
          height: 480,
        },
      });
    });
  });

  describe('pluggable safety scanner (NFR-008)', () => {
    it('passes clean buffers and rejects signature matches or custom scanner hits as unsafe', async () => {
      const scanner = new DefaultSafetyScanner([Buffer.from('CUSTOM_BAD_BYTES')]);
      const clean = makePngHeader(100, 100);
      expect(
        scanner.scan({
          uploadId: '019363c0-0000-7000-8000-000000000001',
          purpose: 'review_photo',
          contentType: 'image/png',
          buffer: clean,
          width: 100,
          height: 100,
        }),
      ).toEqual({ safe: true });

      const eicar = Buffer.concat([
        clean,
        Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
      ]);
      expect(
        scanner.scan({
          uploadId: '019363c0-0000-7000-8000-000000000001',
          purpose: 'review_photo',
          contentType: 'image/png',
          buffer: eicar,
          width: 100,
          height: 100,
        }),
      ).toMatchObject({ safe: false, reason: 'unsafe' });

      const customPlugin: SafetyScanner = {
        async scan() {
          return { safe: false, reason: 'unsafe', detail: 'NSFW hit' };
        },
      };
      const composite = new CompositeSafetyScanner([scanner, customPlugin]);
      expect(
        await composite.scan({
          uploadId: '019363c0-0000-7000-8000-000000000001',
          purpose: 'profile_image',
          contentType: 'image/png',
          buffer: clean,
          width: 100,
          height: 100,
        }),
      ).toEqual({ safe: false, reason: 'unsafe', detail: 'NSFW hit' });
    });
  });
});
