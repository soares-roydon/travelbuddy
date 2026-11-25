import type { Static } from '@sinclair/typebox';
import { MediaRejectionReasonSchema } from '@travelbuddy/contracts';
import type pg from 'pg';

export type MediaRejectionReason = Static<typeof MediaRejectionReasonSchema>;

export interface LockedMediaUpload {
  id: string;
  purpose: 'review_photo' | 'profile_image';
  status: 'pending_upload' | 'processing' | 'ready' | 'rejected';
  rejectionReason: MediaRejectionReason | null;
}

export interface MediaVariantInput {
  name: 'thumb' | 'medium' | 'large';
  key: string;
  width: number;
  height: number;
  bytes: number;
}

export async function lockMediaUploadById(
  client: pg.PoolClient,
  uploadId: string,
): Promise<LockedMediaUpload | null> {
  const { rows } = await client.query(
    `SELECT id, purpose, status, rejection_reason
     FROM media_uploads
     WHERE id = $1
     FOR UPDATE`,
    [uploadId],
  );
  if (rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  return {
    id: r.id as string,
    purpose: r.purpose as LockedMediaUpload['purpose'],
    status: r.status as LockedMediaUpload['status'],
    rejectionReason: (r.rejection_reason as MediaRejectionReason | null) ?? null,
  };
}

export async function markMediaUploadReady(
  client: pg.PoolClient,
  input: { uploadId: string; width: number; height: number },
): Promise<void> {
  await client.query(
    `UPDATE media_uploads
     SET status = 'ready',
         rejection_reason = NULL,
         width = $2,
         height = $3,
         updated_at = now()
     WHERE id = $1`,
    [input.uploadId, input.width, input.height],
  );
}

export async function insertMediaUploadVariants(
  client: pg.PoolClient,
  uploadId: string,
  variants: MediaVariantInput[],
): Promise<void> {
  if (variants.length === 0) return;

  const names = variants.map((v) => v.name);
  const keys = variants.map((v) => v.key);
  const widths = variants.map((v) => v.width);
  const heights = variants.map((v) => v.height);
  const bytes = variants.map((v) => v.bytes);

  await client.query(
    `INSERT INTO media_upload_variants (upload_id, name, s3_key, width, height, bytes)
     SELECT $1::uuid, n, k, w, h, b
     FROM unnest($2::text[], $3::text[], $4::int[], $5::int[], $6::int[]) AS t(n, k, w, h, b)`,
    [uploadId, names, keys, widths, heights, bytes],
  );
}

export async function markMediaUploadRejected(
  client: pg.PoolClient,
  input: { uploadId: string; rejectionReason: MediaRejectionReason },
): Promise<void> {
  await client.query(
    `UPDATE media_uploads
     SET status = 'rejected',
         rejection_reason = $2,
         width = NULL,
         height = NULL,
         updated_at = now()
     WHERE id = $1`,
    [input.uploadId, input.rejectionReason],
  );
}
