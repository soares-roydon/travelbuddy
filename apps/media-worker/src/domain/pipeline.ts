import type { InternalMediaResultBody } from '@travelbuddy/contracts';
import type { Logger } from 'pino';
import { inspectImage } from './image-inspector.js';
import { validateByteSize } from './limits.js';
import { validateMagicBytes } from './magic-bytes.js';
import type { SafetyScanner } from './safety-scanner.js';
import {
  CorruptImageError,
  type ImageTranscoder,
  type InspectedImage,
  type MediaCallbackClient,
  type MediaJob,
  type ObjectStorage,
  type RejectionReason,
} from './types.js';
import { planVariants } from './variant-planner.js';

export interface PipelineDeps {
  storage: ObjectStorage;
  transcoder: ImageTranscoder;
  safetyScanner: SafetyScanner;
  callbackClient: MediaCallbackClient;
}

export type ValidationOutcome =
  | { ok: true; image: InspectedImage }
  | { ok: false; reason: RejectionReason; detail: string };

/**
 * Pure validation sequence: byte size -> magic bytes -> decode limits/headers -> pluggable safety scan.
 */
export async function validateMediaBuffer(
  buffer: Buffer,
  job: MediaJob,
  safetyScanner: SafetyScanner,
): Promise<ValidationOutcome> {
  const sizeCheck = validateByteSize(buffer.byteLength, job.purpose);
  if (!sizeCheck.ok) {
    return sizeCheck;
  }

  const magicCheck = validateMagicBytes(buffer, job.declaredContentType);
  if (!magicCheck.ok) {
    return magicCheck;
  }

  const inspectCheck = inspectImage(buffer, magicCheck.contentType);
  if (!inspectCheck.ok) {
    return inspectCheck;
  }

  const safetyResult = await safetyScanner.scan({
    uploadId: job.uploadId,
    purpose: job.purpose,
    contentType: magicCheck.contentType,
    buffer,
    width: inspectCheck.image.width,
    height: inspectCheck.image.height,
  });

  if (!safetyResult.safe) {
    return {
      ok: false,
      reason: 'unsafe',
      detail: safetyResult.detail ?? 'Image flagged by safety scanner',
    };
  }

  return { ok: true, image: inspectCheck.image };
}

export interface PipelineExecutionResult {
  uploadId: string;
  status: 'ready' | 'rejected';
  rejectionReason?: RejectionReason;
}

/**
 * Executes a single validated MediaJob end-to-end (FR-087, FR-105, NFR-008, AC-017).
 * Ensures rawKey is deleted after either success or deterministic rejection, and posts callback before completion.
 */
export async function executeMediaJob(
  job: MediaJob,
  deps: PipelineDeps,
  logger?: Pick<Logger, 'info' | 'warn' | 'error'>,
): Promise<PipelineExecutionResult> {
  const rawBuffer = await deps.storage.getObject(job.bucket, job.rawKey);
  const validation = await validateMediaBuffer(rawBuffer, job, deps.safetyScanner);

  if (!validation.ok) {
    const rejectedBody: InternalMediaResultBody = {
      uploadId: job.uploadId,
      status: 'rejected',
      rejectionReason: validation.reason,
    };
    await deps.callbackClient.sendResult(rejectedBody);
    await deps.storage.deleteObject(job.bucket, job.rawKey);
    logger?.info(
      { uploadId: job.uploadId, status: 'rejected', rejectionReason: validation.reason },
      'media job rejected',
    );
    return {
      uploadId: job.uploadId,
      status: 'rejected',
      rejectionReason: validation.reason,
    };
  }

  const plannedVariants = planVariants(
    job.uploadId,
    job.purpose,
    validation.image.width,
    validation.image.height,
  );

  let transcoded;
  try {
    transcoded = await deps.transcoder.transcodeVariants({
      buffer: rawBuffer,
      plannedVariants,
    });
  } catch (err) {
    if (err instanceof CorruptImageError) {
      await deps.callbackClient.sendResult({
        uploadId: job.uploadId,
        status: 'rejected',
        rejectionReason: 'corrupt',
      });
      await deps.storage.deleteObject(job.bucket, job.rawKey);
      logger?.info(
        { uploadId: job.uploadId, status: 'rejected', rejectionReason: 'corrupt' },
        'media job rejected during decode',
      );
      return {
        uploadId: job.uploadId,
        status: 'rejected',
        rejectionReason: 'corrupt',
      };
    }
    throw err;
  }

  for (const variant of transcoded) {
    await deps.storage.putObject(job.bucket, variant.key, variant.buffer, 'image/webp');
  }

  const readyBody: InternalMediaResultBody = {
    uploadId: job.uploadId,
    status: 'ready',
    width: validation.image.width,
    height: validation.image.height,
    variants: transcoded.map((v) => ({
      name: v.name,
      key: v.key,
      width: v.width,
      height: v.height,
      bytes: v.bytes,
    })),
  };

  await deps.callbackClient.sendResult(readyBody);
  await deps.storage.deleteObject(job.bucket, job.rawKey);
  logger?.info(
    {
      uploadId: job.uploadId,
      status: 'ready',
      width: validation.image.width,
      height: validation.image.height,
      variantCount: transcoded.length,
    },
    'media job ready',
  );

  return {
    uploadId: job.uploadId,
    status: 'ready',
  };
}
