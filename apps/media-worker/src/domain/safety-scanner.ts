import type { MediaPurpose } from '@travelbuddy/contracts';
import type { AllowedContentType } from './types.js';

export interface SafetyScanInput {
  uploadId: string;
  purpose: MediaPurpose;
  contentType: AllowedContentType;
  buffer: Uint8Array;
  width: number;
  height: number;
}

export type SafetyScanResult =
  | { safe: true }
  | { safe: false; reason: 'unsafe'; detail?: string };

export interface SafetyScanner {
  scan(input: SafetyScanInput): Promise<SafetyScanResult> | SafetyScanResult;
}

const EICAR_SIGNATURE = Buffer.from(
  'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*',
  'ascii',
);

/**
 * Pure zero-I/O pluggable safety scanner checking known malicious/test byte signatures (NFR-008).
 */
export class DefaultSafetyScanner implements SafetyScanner {
  private readonly blockedSignatures: Buffer[];

  constructor(extraSignatures: Uint8Array[] = []) {
    this.blockedSignatures = [
      EICAR_SIGNATURE,
      ...extraSignatures.map((sig) => Buffer.from(sig)),
    ];
  }

  scan(input: SafetyScanInput): SafetyScanResult {
    const haystack = Buffer.isBuffer(input.buffer)
      ? input.buffer
      : Buffer.from(input.buffer.buffer, input.buffer.byteOffset, input.buffer.byteLength);

    for (const sig of this.blockedSignatures) {
      if (sig.length > 0 && haystack.includes(sig)) {
        return {
          safe: false,
          reason: 'unsafe',
          detail: 'Matched blocked safety signature',
        };
      }
    }

    return { safe: true };
  }
}

export class CompositeSafetyScanner implements SafetyScanner {
  constructor(private readonly scanners: SafetyScanner[]) {}

  async scan(input: SafetyScanInput): Promise<SafetyScanResult> {
    for (const scanner of this.scanners) {
      const res = await scanner.scan(input);
      if (!res.safe) {
        return res;
      }
    }
    return { safe: true };
  }
}
