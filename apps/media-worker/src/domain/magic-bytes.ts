import type { AllowedContentType } from './types.js';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * Detects image MIME type purely from leading magic bytes (NFR-008).
 */
export function detectImageContentType(buffer: Uint8Array): AllowedContentType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (buffer.length >= PNG_SIGNATURE.length) {
    let matchesPng = true;
    for (let i = 0; i < PNG_SIGNATURE.length; i++) {
      if (buffer[i] !== PNG_SIGNATURE[i]) {
        matchesPng = false;
        break;
      }
    }
    if (matchesPng) {
      return 'image/png';
    }
  }

  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && // R
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x46 && // F
    buffer[8] === 0x57 && // W
    buffer[9] === 0x45 && // E
    buffer[10] === 0x42 && // B
    buffer[11] === 0x50 // P
  ) {
    return 'image/webp';
  }

  return null;
}

export type MagicBytesValidationResult =
  | { ok: true; contentType: AllowedContentType }
  | { ok: false; reason: 'unsupported_type'; detail: string };

/**
 * Ensures detected magic bytes match the declared upload content type (FR-087, FR-105, NFR-008).
 */
export function validateMagicBytes(
  buffer: Uint8Array,
  declaredContentType: AllowedContentType,
): MagicBytesValidationResult {
  const detected = detectImageContentType(buffer);
  if (!detected) {
    return {
      ok: false,
      reason: 'unsupported_type',
      detail: 'File signature is not a supported JPEG, PNG, or WebP image',
    };
  }
  if (detected !== declaredContentType) {
    return {
      ok: false,
      reason: 'unsupported_type',
      detail: `Detected type ${detected} does not match declaredContentType ${declaredContentType}`,
    };
  }
  return { ok: true, contentType: detected };
}
