import type { MediaPurpose, MediaUpload } from '@travelbuddy/contracts';
import { api, ApiError } from '@/lib/api';

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];

export const MAX_MEDIA_BYTES: Record<MediaPurpose, number> = {
  review_photo: 8_388_608, // 8 MB per API §4.8
  profile_image: 5_242_880, // 5 MB per API §4.8
};

export type MediaUploadStage =
  | 'validating'
  | 'requesting_ticket'
  | 'uploading'
  | 'completing'
  | 'processing'
  | 'ready'
  | 'rejected';

export class MediaUploadError extends Error {
  readonly code:
    | 'unsupported_media_type'
    | 'payload_too_large'
    | 'storage_upload_failed'
    | 'processing_rejected'
    | 'processing_timeout'
    | 'aborted';
  readonly rejectionReason?: MediaUpload['rejectionReason'];

  constructor(
    code: MediaUploadError['code'],
    message: string,
    rejectionReason?: MediaUpload['rejectionReason'],
  ) {
    super(message);
    this.name = 'MediaUploadError';
    this.code = code;
    this.rejectionReason = rejectionReason;
  }
}

export interface UploadMediaOptions {
  purpose: MediaPurpose;
  onStage?: (stage: MediaUploadStage) => void;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  signal?: AbortSignal;
}

function isAllowedImageType(type: string): type is AllowedImageType {
  return (ALLOWED_IMAGE_TYPES as readonly string[]).includes(type);
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new MediaUploadError('aborted', 'Upload cancelled.'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new MediaUploadError('aborted', 'Upload cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Validates file size/type against §4.8 limits before requesting a presigned ticket.
 */
export function validateMediaFile(file: File, purpose: MediaPurpose): AllowedImageType {
  if (!isAllowedImageType(file.type)) {
    throw new MediaUploadError(
      'unsupported_media_type',
      'Please choose a JPEG, PNG, or WebP image.',
    );
  }
  const maxBytes = MAX_MEDIA_BYTES[purpose];
  if (file.size <= 0 || file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new MediaUploadError(
      'payload_too_large',
      `Image must be smaller than ${maxMb} MB.`,
    );
  }
  return file.type;
}

/**
 * Full presigned media pipeline (§4.8):
 * 1. Client validation (JPEG/PNG/WebP, 5 MB profile / 8 MB review)
 * 2. POST /v1/media/uploads -> presigned PUT ticket
 * 3. Direct PUT to object storage (no credentials/auth header)
 * 4. POST /v1/media/uploads/:uploadId/complete
 * 5. Poll GET /v1/media/uploads/:uploadId until status === 'ready' or 'rejected'
 */
export async function uploadMedia(
  file: File,
  options: UploadMediaOptions,
): Promise<MediaUpload> {
  const {
    purpose,
    onStage,
    pollIntervalMs = 1000,
    maxPollAttempts = 30,
    signal,
  } = options;

  onStage?.('validating');
  const contentType = validateMediaFile(file, purpose);

  onStage?.('requesting_ticket');
  const ticket = await api.media.createUpload({
    contentType,
    sizeBytes: file.size,
    purpose,
  });

  onStage?.('uploading');
  const putHeaders = new Headers(ticket.put.headers);
  if (!putHeaders.has('Content-Type')) {
    putHeaders.set('Content-Type', contentType);
  }

  let putRes: Response;
  try {
    putRes = await fetch(ticket.put.url, {
      method: 'PUT',
      headers: putHeaders,
      body: file,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new MediaUploadError('aborted', 'Upload cancelled.');
    }
    throw new MediaUploadError(
      'storage_upload_failed',
      'Could not upload image to storage. Please retry.',
    );
  }

  if (!putRes.ok) {
    throw new MediaUploadError(
      'storage_upload_failed',
      `Storage upload failed with status ${putRes.status}.`,
    );
  }

  onStage?.('completing');
  let upload = await api.media.completeUpload(ticket.upload.id);

  if (upload.status === 'ready') {
    onStage?.('ready');
    return upload;
  }
  if (upload.status === 'rejected') {
    onStage?.('rejected');
    throw new MediaUploadError(
      'processing_rejected',
      `Photo rejected (${upload.rejectionReason ?? 'invalid image'}).`,
      upload.rejectionReason,
    );
  }

  onStage?.('processing');
  for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
    await delay(pollIntervalMs, signal);
    try {
      upload = await api.media.getUpload(ticket.upload.id, signal);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'network_error') {
        continue;
      }
      throw err;
    }

    if (upload.status === 'ready') {
      onStage?.('ready');
      return upload;
    }
    if (upload.status === 'rejected') {
      onStage?.('rejected');
      throw new MediaUploadError(
        'processing_rejected',
        `Photo rejected (${upload.rejectionReason ?? 'invalid image'}).`,
        upload.rejectionReason,
      );
    }
  }

  throw new MediaUploadError(
    'processing_timeout',
    'Image processing is taking longer than expected. Please check again shortly.',
  );
}
