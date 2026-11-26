import { MAX_IMAGE_HEIGHT, MAX_IMAGE_PIXELS, MAX_IMAGE_WIDTH } from './limits.js';
import type { AllowedContentType, ExifOrientation, InspectedImage } from './types.js';

export type ImageInspectionResult =
  | { ok: true; image: InspectedImage }
  | { ok: false; reason: 'corrupt'; detail: string };

const SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3,
  0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf,
]);

function readUInt16BE(buf: Uint8Array, offset: number): number {
  return (buf[offset]! << 8) | buf[offset + 1]!;
}

function readUInt16LE(buf: Uint8Array, offset: number): number {
  return buf[offset]! | (buf[offset + 1]! << 8);
}

function readUInt32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset]! << 24) |
      (buf[offset + 1]! << 16) |
      (buf[offset + 2]! << 8) |
      buf[offset + 3]!) >>> 0
  );
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset]! |
      (buf[offset + 1]! << 8) |
      (buf[offset + 2]! << 16) |
      (buf[offset + 3]! << 24)) >>> 0
  );
}

function readFourCC(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(buf[offset]!, buf[offset + 1]!, buf[offset + 2]!, buf[offset + 3]!);
}

/**
 * Parses EXIF IFD0 Orientation tag (0x0112) from a raw TIFF header buffer.
 */
export function parseExifOrientationFromTiff(tiff: Uint8Array): ExifOrientation {
  if (tiff.length < 8) return 1;

  const isLittleEndian = tiff[0] === 0x49 && tiff[1] === 0x49; // 'II'
  const isBigEndian = tiff[0] === 0x4d && tiff[1] === 0x4d; // 'MM'
  if (!isLittleEndian && !isBigEndian) return 1;

  const u16 = (off: number) => (isLittleEndian ? readUInt16LE(tiff, off) : readUInt16BE(tiff, off));
  const u32 = (off: number) => (isLittleEndian ? readUInt32LE(tiff, off) : readUInt32BE(tiff, off));

  if (u16(2) !== 42) return 1;
  const ifd0Offset = u32(4);
  if (ifd0Offset + 2 > tiff.length) return 1;

  const entryCount = u16(ifd0Offset);
  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifd0Offset + 2 + i * 12;
    if (entryOffset + 12 > tiff.length) break;

    const tag = u16(entryOffset);
    if (tag === 0x0112) {
      const value = u16(entryOffset + 8);
      if (value >= 1 && value <= 8) {
        return value as ExifOrientation;
      }
      return 1;
    }
  }
  return 1;
}

function parseExifPayloadOrientation(payload: Uint8Array): ExifOrientation {
  if (
    payload.length >= 6 &&
    payload[0] === 0x45 && // E
    payload[1] === 0x78 && // x
    payload[2] === 0x69 && // i
    payload[3] === 0x66 && // f
    payload[4] === 0x00 &&
    payload[5] === 0x00
  ) {
    return parseExifOrientationFromTiff(payload.subarray(6));
  }
  return parseExifOrientationFromTiff(payload);
}

function inspectJpeg(buf: Uint8Array): {
  rawWidth: number;
  rawHeight: number;
  orientation: ExifOrientation;
} | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  let orientation: ExifOrientation = 1;

  while (offset < buf.length) {
    while (offset < buf.length && buf[offset] !== 0xff) {
      offset++;
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset++;
    }
    if (offset >= buf.length) break;

    const marker = buf[offset]!;
    offset++;

    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      if (marker === 0xd9) break; // EOI
      continue;
    }

    if (marker === 0xda) {
      // SOS reached without SOF frame header
      break;
    }

    if (offset + 2 > buf.length) return null;
    const segmentLength = readUInt16BE(buf, offset);
    if (segmentLength < 2 || offset + segmentLength > buf.length) {
      return null;
    }

    const dataStart = offset + 2;
    const dataEnd = offset + segmentLength;

    if (marker === 0xe1 && segmentLength >= 8) {
      const app1 = buf.subarray(dataStart, dataEnd);
      if (
        app1[0] === 0x45 &&
        app1[1] === 0x78 &&
        app1[2] === 0x69 &&
        app1[3] === 0x66 &&
        app1[4] === 0x00 &&
        app1[5] === 0x00
      ) {
        orientation = parseExifOrientationFromTiff(app1.subarray(6));
      }
    } else if (SOF_MARKERS.has(marker)) {
      if (dataStart + 5 > dataEnd) return null;
      const rawHeight = readUInt16BE(buf, dataStart + 1);
      const rawWidth = readUInt16BE(buf, dataStart + 3);
      return { rawWidth, rawHeight, orientation };
    }

    offset = dataEnd;
  }

  return null;
}

function inspectPng(buf: Uint8Array): {
  rawWidth: number;
  rawHeight: number;
  orientation: ExifOrientation;
} | null {
  if (buf.length < 33) return null;
  if (readFourCC(buf, 12) !== 'IHDR') return null;

  const ihdrLength = readUInt32BE(buf, 8);
  if (ihdrLength !== 13) return null;

  const rawWidth = readUInt32BE(buf, 16);
  const rawHeight = readUInt32BE(buf, 20);
  let orientation: ExifOrientation = 1;

  let offset = 8;
  while (offset + 12 <= buf.length) {
    const chunkLen = readUInt32BE(buf, offset);
    const chunkType = readFourCC(buf, offset + 4);
    const dataStart = offset + 8;
    const nextOffset = dataStart + chunkLen + 4;
    if (nextOffset > buf.length) {
      return null;
    }

    if (chunkType === 'eXIf') {
      orientation = parseExifPayloadOrientation(buf.subarray(dataStart, dataStart + chunkLen));
    } else if (chunkType === 'IEND') {
      break;
    }
    offset = nextOffset;
  }

  return { rawWidth, rawHeight, orientation };
}

function inspectWebp(buf: Uint8Array): {
  rawWidth: number;
  rawHeight: number;
  orientation: ExifOrientation;
} | null {
  if (buf.length < 20) return null;
  if (readFourCC(buf, 0) !== 'RIFF' || readFourCC(buf, 8) !== 'WEBP') return null;

  const riffSize = readUInt32LE(buf, 4);
  if (riffSize < 12 || 8 + riffSize > buf.length) {
    return null;
  }

  let rawWidth: number | null = null;
  let rawHeight: number | null = null;
  let orientation: ExifOrientation = 1;

  let offset = 12;
  const limit = 8 + riffSize;
  while (offset + 8 <= limit) {
    const chunkId = readFourCC(buf, offset);
    const chunkSize = readUInt32LE(buf, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > limit) return null;

    if (chunkId === 'VP8 ' && rawWidth === null) {
      if (chunkSize < 10) return null;
      // VP8 keyframe sync code 0x9D 0x01 0x2A at payload bytes 3..5
      if (buf[dataStart + 3] !== 0x9d || buf[dataStart + 4] !== 0x01 || buf[dataStart + 5] !== 0x2a) {
        return null;
      }
      rawWidth = readUInt16LE(buf, dataStart + 6) & 0x3fff;
      rawHeight = readUInt16LE(buf, dataStart + 8) & 0x3fff;
    } else if (chunkId === 'VP8L' && rawWidth === null) {
      if (chunkSize < 5 || buf[dataStart] !== 0x2f) return null;
      const packed = readUInt32LE(buf, dataStart + 1);
      rawWidth = (packed & 0x3fff) + 1;
      rawHeight = ((packed >> 14) & 0x3fff) + 1;
    } else if (chunkId === 'VP8X' && rawWidth === null) {
      if (chunkSize < 10) return null;
      rawWidth =
        1 + (buf[dataStart + 4]! | (buf[dataStart + 5]! << 8) | (buf[dataStart + 6]! << 16));
      rawHeight =
        1 + (buf[dataStart + 7]! | (buf[dataStart + 8]! << 8) | (buf[dataStart + 9]! << 16));
    } else if (chunkId === 'EXIF') {
      orientation = parseExifPayloadOrientation(buf.subarray(dataStart, dataEnd));
    }

    offset = dataEnd + (chunkSize & 1);
  }

  if (rawWidth === null || rawHeight === null) return null;
  return { rawWidth, rawHeight, orientation };
}

/**
 * Pure container/header inspection enforcing decode-bomb limits (8000x8000 / 40 MP)
 * and computing EXIF-oriented dimensions (FR-087, FR-105, NFR-008).
 */
export function inspectImage(
  buffer: Uint8Array,
  contentType: AllowedContentType,
): ImageInspectionResult {
  let parsed: { rawWidth: number; rawHeight: number; orientation: ExifOrientation } | null = null;
  if (contentType === 'image/jpeg') {
    parsed = inspectJpeg(buffer);
  } else if (contentType === 'image/png') {
    parsed = inspectPng(buffer);
  } else if (contentType === 'image/webp') {
    parsed = inspectWebp(buffer);
  }

  if (!parsed) {
    return {
      ok: false,
      reason: 'corrupt',
      detail: `Malformed or truncated ${contentType} header`,
    };
  }

  const { rawWidth, rawHeight, orientation } = parsed;
  if (rawWidth <= 0 || rawHeight <= 0) {
    return {
      ok: false,
      reason: 'corrupt',
      detail: `Invalid image dimensions ${rawWidth}x${rawHeight}`,
    };
  }

  if (rawWidth > MAX_IMAGE_WIDTH || rawHeight > MAX_IMAGE_HEIGHT) {
    return {
      ok: false,
      reason: 'corrupt',
      detail: `Image dimensions ${rawWidth}x${rawHeight} exceed ${MAX_IMAGE_WIDTH}x${MAX_IMAGE_HEIGHT} limit`,
    };
  }

  if (rawWidth * rawHeight > MAX_IMAGE_PIXELS) {
    return {
      ok: false,
      reason: 'corrupt',
      detail: `Image pixel count ${rawWidth * rawHeight} exceeds ${MAX_IMAGE_PIXELS} (40 MP) limit`,
    };
  }

  const swapsAxes = orientation >= 5 && orientation <= 8;
  return {
    ok: true,
    image: {
      contentType,
      rawWidth,
      rawHeight,
      orientation,
      width: swapsAxes ? rawHeight : rawWidth,
      height: swapsAxes ? rawWidth : rawHeight,
    },
  };
}
