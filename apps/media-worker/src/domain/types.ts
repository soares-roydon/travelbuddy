import type { InternalMediaResultBody, MediaPurpose } from '@travelbuddy/contracts';

export type AllowedContentType = 'image/jpeg' | 'image/png' | 'image/webp';
export type RejectionReason = 'unsupported_type' | 'too_large' | 'corrupt' | 'unsafe';
export type VariantName = 'thumb' | 'medium' | 'large';
export type ExifOrientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

export interface MediaJob {
  uploadId: string;
  purpose: MediaPurpose;
  bucket: string;
  rawKey: string;
  declaredContentType: AllowedContentType;
  declaredSizeBytes: number;
  attempt: number;
}

export interface InspectedImage {
  contentType: AllowedContentType;
  rawWidth: number;
  rawHeight: number;
  orientation: ExifOrientation;
  width: number;
  height: number;
}

export interface PlannedVariant {
  name: VariantName;
  key: string;
  width: number;
  height: number;
  fit: 'inside' | 'cover';
}

export interface TranscodedVariant {
  name: VariantName;
  key: string;
  width: number;
  height: number;
  bytes: number;
  buffer: Buffer;
}

export interface ObjectStorage {
  getObject(bucket: string, key: string): Promise<Buffer>;
  putObject(bucket: string, key: string, body: Buffer, contentType: string): Promise<void>;
  deleteObject(bucket: string, key: string): Promise<void>;
}

export interface ImageTranscoder {
  transcodeVariants(input: {
    buffer: Buffer;
    plannedVariants: PlannedVariant[];
  }): Promise<TranscodedVariant[]>;
}

export interface MediaCallbackClient {
  sendResult(body: InternalMediaResultBody): Promise<void>;
}

export class CorruptImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CorruptImageError';
  }
}
