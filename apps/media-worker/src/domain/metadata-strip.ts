const METADATA_CHUNK_IDS = new Set(['EXIF', 'XMP ', 'ICCP']);

function readFourCC(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(buf[offset]!, buf[offset + 1]!, buf[offset + 2]!, buf[offset + 3]!);
}

function readUInt32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset]! |
      (buf[offset + 1]! << 8) |
      (buf[offset + 2]! << 16) |
      (buf[offset + 3]! << 24)) >>> 0
  );
}

/**
 * Inspects a WebP RIFF container and returns any metadata chunk FourCCs present (NFR-008).
 */
export function inspectWebpMetadataChunks(buffer: Uint8Array): string[] {
  if (buffer.length < 12 || readFourCC(buffer, 0) !== 'RIFF' || readFourCC(buffer, 8) !== 'WEBP') {
    throw new Error('Buffer is not a valid WebP RIFF container');
  }

  const riffSize = readUInt32LE(buffer, 4);
  const limit = Math.min(buffer.length, 8 + riffSize);
  const found: string[] = [];

  let offset = 12;
  while (offset + 8 <= limit) {
    const chunkId = readFourCC(buffer, offset);
    const chunkSize = readUInt32LE(buffer, offset + 4);
    const dataEnd = offset + 8 + chunkSize;
    if (dataEnd > limit) {
      throw new Error(`Truncated WebP chunk ${chunkId}`);
    }
    if (METADATA_CHUNK_IDS.has(chunkId)) {
      found.push(chunkId);
    }
    offset = dataEnd + (chunkSize & 1);
  }

  return found;
}

/**
 * Pure WebP RIFF container stripper that removes EXIF, XMP, and ICCP chunks
 * and clears corresponding VP8X feature flags (FR-105, NFR-008).
 */
export function stripWebpMetadataChunks(buffer: Uint8Array): Buffer {
  if (buffer.length < 12 || readFourCC(buffer, 0) !== 'RIFF' || readFourCC(buffer, 8) !== 'WEBP') {
    throw new Error('Buffer is not a valid WebP RIFF container');
  }

  const riffSize = readUInt32LE(buffer, 4);
  const limit = Math.min(buffer.length, 8 + riffSize);
  const keptChunks: Buffer[] = [];

  let offset = 12;
  while (offset + 8 <= limit) {
    const chunkId = readFourCC(buffer, offset);
    const chunkSize = readUInt32LE(buffer, offset + 4);
    const paddedEnd = Math.min(limit, offset + 8 + chunkSize + (chunkSize & 1));

    if (!METADATA_CHUNK_IDS.has(chunkId)) {
      const chunkSlice = Buffer.from(buffer.subarray(offset, paddedEnd));
      if (chunkId === 'VP8X' && chunkSlice.length >= 12) {
        // Clear ICCP (bit 5: 0x20), EXIF (bit 3: 0x08), XMP (bit 2: 0x04)
        chunkSlice[8] = chunkSlice[8]! & ~(0x20 | 0x08 | 0x04);
      }
      keptChunks.push(chunkSlice);
    }

    offset = paddedEnd;
  }

  const payloadLength = 4 + keptChunks.reduce((sum, c) => sum + c.length, 0);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(payloadLength, 4);
  header.write('WEBP', 8, 'ascii');

  return Buffer.concat([header, ...keptChunks]);
}
