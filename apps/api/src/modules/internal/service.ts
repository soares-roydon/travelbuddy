import { createHash, timingSafeEqual } from 'node:crypto';
import type { InternalMediaResultBody } from '@travelbuddy/contracts';
import type pg from 'pg';
import { AppError } from '../../shared/app-error.js';
import * as repo from './repo.js';

/**
 * Constant-time comparison for internal Bearer service token (API §7).
 */
export function verifyServiceToken(
  authorizationHeader: string | undefined,
  expectedToken: string | undefined,
): boolean {
  if (!authorizationHeader || !expectedToken) {
    return false;
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match) {
    return false;
  }
  const provided = match[1];
  if (!provided) {
    return false;
  }
  const providedDigest = createHash('sha256').update(provided, 'utf-8').digest();
  const expectedDigest = createHash('sha256').update(expectedToken, 'utf-8').digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export class InternalService {
  constructor(private readonly pg: pg.Pool) {}

  /**
   * Handles media-worker processing results idempotently (FR-087, FR-105, NFR-008, AC-017).
   */
  async processMediaResult(body: InternalMediaResultBody): Promise<void> {
    if (body.status === 'ready') {
      if (
        body.width === undefined ||
        body.height === undefined ||
        !body.variants ||
        body.variants.length === 0
      ) {
        throw new AppError(
          'validation_failed',
          400,
          'Ready media results must include width, height, and variants',
          {
            errors: [
              {
                path: '/variants',
                message: 'width, height, and at least one variant are required when status is ready',
              },
            ],
          },
        );
      }
    } else if (!body.rejectionReason) {
      throw new AppError(
        'validation_failed',
        400,
        'Rejected media results must include rejectionReason',
        {
          errors: [
            {
              path: '/rejectionReason',
              message: 'rejectionReason is required when status is rejected',
            },
          ],
        },
      );
    }

    const client = await this.pg.connect();
    try {
      await client.query('BEGIN');

      const upload = await repo.lockMediaUploadById(client, body.uploadId);
      if (!upload) {
        throw new AppError('not_found', 404, 'Upload not found');
      }

      if (upload.status === 'pending_upload') {
        throw new AppError(
          'invalid_state',
          409,
          'Upload is in pending_upload state and cannot receive results',
        );
      }

      if (upload.status === 'ready') {
        if (body.status === 'ready') {
          await client.query('COMMIT');
          return;
        }
        throw new AppError('invalid_state', 409, 'Upload is already in ready state');
      }

      if (upload.status === 'rejected') {
        if (body.status === 'rejected') {
          await client.query('COMMIT');
          return;
        }
        throw new AppError('invalid_state', 409, 'Upload is already in rejected state');
      }

      if (body.status === 'ready') {
        await repo.markMediaUploadReady(client, {
          uploadId: body.uploadId,
          width: body.width!,
          height: body.height!,
        });
        await repo.insertMediaUploadVariants(client, body.uploadId, body.variants!);
      } else {
        await repo.markMediaUploadRejected(client, {
          uploadId: body.uploadId,
          rejectionReason: body.rejectionReason!,
        });
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
}
