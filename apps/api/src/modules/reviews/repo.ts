import type { Static } from '@sinclair/typebox';
import { MediaRejectionReasonSchema, type MediaPurpose } from '@travelbuddy/contracts';
import type pg from 'pg';
import { AppError } from '../../shared/app-error.js';
import type { MediaVariantRecord } from './helpers.js';
import type { ReportReason, ReviewSort } from './schemas.js';

export type MediaRejectionReason = Static<typeof MediaRejectionReasonSchema>;

export type DbClient = pg.Pool | pg.PoolClient;

export interface ReviewRow {
  id: string;
  placeId: string;
  userId: string;
  rating: number;
  body: string | null;
  createdAt: Date;
  updatedAt: Date;
  cursorTs: string;
  authorUsername: string;
  authorDisplayName: string;
  authorAvatarUploadId: string | null;
  authorAvatarStatus: string | null;
  authorAvatarMediumKey: string | null;
}

export interface ReviewPhotoRow {
  uploadId: string;
  reviewId: string;
  width: number;
  height: number;
  thumbKey: string | null;
  mediumKey: string | null;
  largeKey: string | null;
}

export interface PlacePhotoRow {
  id: string;
  source: 'curated' | 'community';
  thumbUrl: string | null;
  mediumUrl: string | null;
  largeUrl: string | null;
  thumbKey: string | null;
  mediumKey: string | null;
  largeKey: string | null;
  width: number;
  height: number;
  credit: string | null;
  reviewId: string | null;
  cursorTs: string;
}

export interface MediaUploadRow {
  id: string;
  userId: string;
  purpose: MediaPurpose;
  status: 'pending_upload' | 'processing' | 'ready' | 'rejected';
  rejectionReason: MediaRejectionReason | null;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  s3RawKey: string;
  width: number | null;
  height: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface LockedUploadRow extends MediaUploadRow {
  isAttached: boolean;
}

function isUniqueViolation(err: unknown, constraintName?: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr.code !== '23505') return false;
  if (constraintName && pgErr.constraint && pgErr.constraint !== constraintName) {
    return false;
  }
  return true;
}

function mapMediaUploadRow(row: Record<string, unknown>): MediaUploadRow {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    purpose: row.purpose as MediaPurpose,
    status: row.status as MediaUploadRow['status'],
    rejectionReason: (row.rejection_reason as MediaRejectionReason | null) ?? null,
    contentType: row.content_type as MediaUploadRow['contentType'],
    sizeBytes: Number(row.size_bytes),
    s3RawKey: row.s3_raw_key as string,
    width: row.width === null ? null : Number(row.width),
    height: row.height === null ? null : Number(row.height),
    createdAt: row.created_at as Date,
    updatedAt: row.updated_at as Date,
  };
}

function mapReviewRow(row: Record<string, unknown>): ReviewRow {
  return {
    id: row.id as string,
    placeId: row.place_id as string,
    userId: row.user_id as string,
    rating: Number(row.rating),
    body: (row.body as string | null) ?? null,
    createdAt: row.created_at as Date,
    updatedAt: row.updated_at as Date,
    cursorTs: row.cursor_ts as string,
    authorUsername: row.author_username as string,
    authorDisplayName: row.author_display_name as string,
    authorAvatarUploadId: (row.author_avatar_upload_id as string | null) ?? null,
    authorAvatarStatus: (row.author_avatar_status as string | null) ?? null,
    authorAvatarMediumKey: (row.author_avatar_medium_key as string | null) ?? null,
  };
}

export async function isActivePlace(db: DbClient, placeId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    'SELECT 1 FROM places WHERE id = $1 AND is_active = true',
    [placeId],
  );
  return (rowCount ?? 0) > 0;
}

export async function findReviewMetaById(
  db: DbClient,
  reviewId: string,
  forUpdate = false,
): Promise<{ id: string; placeId: string; userId: string } | null> {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const { rows } = await db.query(
    `SELECT id, place_id, user_id FROM reviews WHERE id = $1${lockClause}`,
    [reviewId],
  );
  if (rows.length === 0) return null;
  const r = rows[0] as Record<string, unknown>;
  return {
    id: r.id as string,
    placeId: r.place_id as string,
    userId: r.user_id as string,
  };
}

const REVIEW_SELECT_COLUMNS = `
  r.id,
  r.place_id,
  r.user_id,
  r.rating,
  r.body,
  r.created_at,
  r.updated_at,
  to_char(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
  u.username AS author_username,
  u.display_name AS author_display_name,
  u.avatar_upload_id AS author_avatar_upload_id,
  au.status AS author_avatar_status,
  auv.s3_key AS author_avatar_medium_key
`;

const REVIEW_FROM_JOINS = `
  FROM reviews r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN media_uploads au ON au.id = u.avatar_upload_id AND au.status = 'ready'
  LEFT JOIN media_upload_variants auv ON auv.upload_id = au.id AND auv.name = 'medium'
`;

export interface ReviewCursor {
  createdAt: string;
  id: string;
  rating?: number;
}

export async function listPlaceReviews(
  db: DbClient,
  opts: {
    placeId: string;
    sort: ReviewSort;
    limit: number;
    cursor: ReviewCursor | null;
  },
): Promise<ReviewRow[]> {
  const params: unknown[] = [opts.placeId];
  let whereExtra = '';
  let orderBy = '';

  if (opts.sort === 'recent') {
    orderBy = 'ORDER BY r.created_at DESC, r.id DESC';
    if (opts.cursor) {
      params.push(opts.cursor.createdAt, opts.cursor.id);
      whereExtra = 'AND (r.created_at, r.id) < ($2::timestamptz, $3::uuid)';
    }
  } else if (opts.sort === 'rating_desc') {
    orderBy = 'ORDER BY r.rating DESC, r.created_at DESC, r.id DESC';
    if (opts.cursor) {
      params.push(opts.cursor.rating, opts.cursor.createdAt, opts.cursor.id);
      whereExtra =
        'AND (r.rating < $2::int OR (r.rating = $2::int AND (r.created_at, r.id) < ($3::timestamptz, $4::uuid)))';
    }
  } else {
    orderBy = 'ORDER BY r.rating ASC, r.created_at DESC, r.id DESC';
    if (opts.cursor) {
      params.push(opts.cursor.rating, opts.cursor.createdAt, opts.cursor.id);
      whereExtra =
        'AND (r.rating > $2::int OR (r.rating = $2::int AND (r.created_at, r.id) < ($3::timestamptz, $4::uuid)))';
    }
  }

  params.push(opts.limit + 1);
  const limitParam = `$${params.length}`;

  const { rows } = await db.query(
    `SELECT ${REVIEW_SELECT_COLUMNS}
     ${REVIEW_FROM_JOINS}
     WHERE r.place_id = $1
     ${whereExtra}
     ${orderBy}
     LIMIT ${limitParam}`,
    params,
  );
  return rows.map((r) => mapReviewRow(r as Record<string, unknown>));
}

export async function listMyReviews(
  db: DbClient,
  opts: {
    userId: string;
    limit: number;
    cursor: { createdAt: string; id: string } | null;
  },
): Promise<ReviewRow[]> {
  const params: unknown[] = [opts.userId];
  let whereExtra = '';
  if (opts.cursor) {
    params.push(opts.cursor.createdAt, opts.cursor.id);
    whereExtra = 'AND (r.created_at, r.id) < ($2::timestamptz, $3::uuid)';
  }
  params.push(opts.limit + 1);
  const limitParam = `$${params.length}`;

  const { rows } = await db.query(
    `SELECT ${REVIEW_SELECT_COLUMNS}
     ${REVIEW_FROM_JOINS}
     WHERE r.user_id = $1
     ${whereExtra}
     ORDER BY r.created_at DESC, r.id DESC
     LIMIT ${limitParam}`,
    params,
  );
  return rows.map((r) => mapReviewRow(r as Record<string, unknown>));
}

export async function getReviewRowById(
  db: DbClient,
  reviewId: string,
): Promise<ReviewRow | null> {
  const { rows } = await db.query(
    `SELECT ${REVIEW_SELECT_COLUMNS}
     ${REVIEW_FROM_JOINS}
     WHERE r.id = $1`,
    [reviewId],
  );
  if (rows.length === 0) return null;
  return mapReviewRow(rows[0] as Record<string, unknown>);
}

export async function listReadyPhotosForReviews(
  db: DbClient,
  reviewIds: string[],
): Promise<ReviewPhotoRow[]> {
  if (reviewIds.length === 0) return [];
  const { rows } = await db.query(
    `SELECT
       mu.id AS upload_id,
       rp.review_id,
       mu.width,
       mu.height,
       MAX(CASE WHEN muv.name = 'thumb' THEN muv.s3_key END) AS thumb_key,
       MAX(CASE WHEN muv.name = 'medium' THEN muv.s3_key END) AS medium_key,
       MAX(CASE WHEN muv.name = 'large' THEN muv.s3_key END) AS large_key
     FROM review_photos rp
     JOIN media_uploads mu ON mu.id = rp.upload_id
     LEFT JOIN media_upload_variants muv ON muv.upload_id = mu.id
     WHERE rp.review_id = ANY($1::uuid[])
       AND mu.status = 'ready'
     GROUP BY rp.id, mu.id, rp.review_id, mu.width, mu.height, rp.sort_order, rp.created_at
     ORDER BY rp.sort_order ASC, rp.created_at ASC, rp.id ASC`,
    [reviewIds],
  );
  return rows.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      uploadId: r.upload_id as string,
      reviewId: r.review_id as string,
      width: Number(r.width),
      height: Number(r.height),
      thumbKey: (r.thumb_key as string | null) ?? null,
      mediumKey: (r.medium_key as string | null) ?? null,
      largeKey: (r.large_key as string | null) ?? null,
    };
  });
}

export async function listPlacePhotos(
  db: DbClient,
  opts: {
    placeId: string;
    limit: number;
    cursor: { createdAt: string; id: string } | null;
  },
): Promise<PlacePhotoRow[]> {
  const params: unknown[] = [
    opts.placeId,
    opts.cursor?.createdAt ?? null,
    opts.cursor?.id ?? null,
    opts.limit + 1,
  ];
  const { rows } = await db.query(
    `WITH combined AS (
       SELECT
         cp.id AS id,
         'curated'::text AS source,
         cp.thumb_url,
         cp.medium_url,
         cp.large_url,
         NULL::text AS thumb_key,
         NULL::text AS medium_key,
         NULL::text AS large_key,
         cp.width,
         cp.height,
         cp.credit,
         NULL::uuid AS review_id,
         cp.created_at
       FROM curated_photos cp
       WHERE cp.place_id = $1

       UNION ALL

       SELECT
         mu.id AS id,
         'community'::text AS source,
         NULL::text AS thumb_url,
         NULL::text AS medium_url,
         NULL::text AS large_url,
         MAX(CASE WHEN muv.name = 'thumb' THEN muv.s3_key END) AS thumb_key,
         MAX(CASE WHEN muv.name = 'medium' THEN muv.s3_key END) AS medium_key,
         MAX(CASE WHEN muv.name = 'large' THEN muv.s3_key END) AS large_key,
         mu.width,
         mu.height,
         NULL::text AS credit,
         rp.review_id AS review_id,
         rp.created_at
       FROM review_photos rp
       JOIN reviews r ON r.id = rp.review_id
       JOIN media_uploads mu ON mu.id = rp.upload_id
       LEFT JOIN media_upload_variants muv ON muv.upload_id = mu.id
       WHERE r.place_id = $1
         AND mu.status = 'ready'
       GROUP BY mu.id, mu.width, mu.height, rp.review_id, rp.created_at
     )
     SELECT
       id,
       source,
       thumb_url,
       medium_url,
       large_url,
       thumb_key,
       medium_key,
       large_key,
       width,
       height,
       credit,
       review_id,
       to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
     FROM combined
     WHERE ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
     ORDER BY created_at DESC, id DESC
     LIMIT $4`,
    params,
  );
  return rows.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      id: r.id as string,
      source: r.source as 'curated' | 'community',
      thumbUrl: (r.thumb_url as string | null) ?? null,
      mediumUrl: (r.medium_url as string | null) ?? null,
      largeUrl: (r.large_url as string | null) ?? null,
      thumbKey: (r.thumb_key as string | null) ?? null,
      mediumKey: (r.medium_key as string | null) ?? null,
      largeKey: (r.large_key as string | null) ?? null,
      width: Number(r.width),
      height: Number(r.height),
      credit: (r.credit as string | null) ?? null,
      reviewId: (r.review_id as string | null) ?? null,
      cursorTs: r.cursor_ts as string,
    };
  });
}

export async function insertReview(
  client: pg.PoolClient,
  input: { placeId: string; userId: string; rating: number; body: string | null },
): Promise<string> {
  try {
    const { rows } = await client.query(
      `INSERT INTO reviews (place_id, user_id, rating, body)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [input.placeId, input.userId, input.rating, input.body],
    );
    return (rows[0] as { id: string }).id;
  } catch (err) {
    if (isUniqueViolation(err, 'reviews_one_per_user_place')) {
      throw new AppError('review_exists', 409, 'You have already reviewed this place');
    }
    throw err;
  }
}

export async function lockUploadsForAttachment(
  client: pg.PoolClient,
  uploadIds: string[],
): Promise<LockedUploadRow[]> {
  if (uploadIds.length === 0) return [];
  const { rows } = await client.query(
    `SELECT
       mu.*,
       EXISTS (SELECT 1 FROM review_photos rp WHERE rp.upload_id = mu.id) AS is_attached
     FROM media_uploads mu
     WHERE mu.id = ANY($1::uuid[])
     FOR UPDATE OF mu`,
    [uploadIds],
  );
  return rows.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      ...mapMediaUploadRow(r),
      isAttached: Boolean(r.is_attached),
    };
  });
}

export async function attachReviewPhotos(
  client: pg.PoolClient,
  reviewId: string,
  uploadIds: string[],
  startSortOrder: number,
): Promise<void> {
  if (uploadIds.length === 0) return;
  const sortOrders = uploadIds.map((_, idx) => startSortOrder + idx);
  await client.query(
    `INSERT INTO review_photos (review_id, upload_id, sort_order)
     SELECT $1::uuid, u_id, s_ord
     FROM unnest($2::uuid[], $3::int[]) AS t(u_id, s_ord)`,
    [reviewId, uploadIds, sortOrders],
  );
}

export async function getReviewPhotoState(
  client: pg.PoolClient,
  reviewId: string,
): Promise<{ activeUploadIds: string[]; maxSortOrder: number }> {
  const { rows } = await client.query(
    `SELECT rp.upload_id, mu.status, rp.sort_order
     FROM review_photos rp
     JOIN media_uploads mu ON mu.id = rp.upload_id
     WHERE rp.review_id = $1
     ORDER BY rp.sort_order ASC, rp.created_at ASC`,
    [reviewId],
  );
  const activeUploadIds: string[] = [];
  let maxSortOrder = -1;
  for (const row of rows) {
    const r = row as { upload_id: string; status: string; sort_order: number };
    if (r.sort_order > maxSortOrder) maxSortOrder = r.sort_order;
    if (r.status !== 'rejected') {
      activeUploadIds.push(r.upload_id);
    }
  }
  return { activeUploadIds, maxSortOrder };
}

export async function removeReviewPhotos(
  client: pg.PoolClient,
  reviewId: string,
  uploadIds: string[],
): Promise<void> {
  if (uploadIds.length === 0) return;
  await client.query(
    `DELETE FROM review_photos
     WHERE review_id = $1 AND upload_id = ANY($2::uuid[])`,
    [reviewId, uploadIds],
  );
}

export async function updateReviewFields(
  client: pg.PoolClient,
  input: {
    reviewId: string;
    userId: string;
    rating?: number;
    bodyProvided: boolean;
    body: string | null;
  },
): Promise<void> {
  const sets: string[] = ['updated_at = now()'];
  const params: unknown[] = [input.reviewId, input.userId];

  if (input.rating !== undefined) {
    params.push(input.rating);
    sets.push(`rating = $${params.length}`);
  }
  if (input.bodyProvided) {
    params.push(input.body);
    sets.push(`body = $${params.length}`);
  }

  await client.query(
    `UPDATE reviews
     SET ${sets.join(', ')}
     WHERE id = $1 AND user_id = $2`,
    params,
  );
}

export async function listReviewPhotoS3Keys(
  client: pg.PoolClient,
  reviewId: string,
): Promise<string[]> {
  const { rows } = await client.query(
    `SELECT mu.s3_raw_key, muv.s3_key AS variant_key
     FROM review_photos rp
     JOIN media_uploads mu ON mu.id = rp.upload_id
     LEFT JOIN media_upload_variants muv ON muv.upload_id = mu.id
     WHERE rp.review_id = $1`,
    [reviewId],
  );
  const keys = new Set<string>();
  for (const row of rows) {
    const r = row as { s3_raw_key: string | null; variant_key: string | null };
    if (r.s3_raw_key) keys.add(r.s3_raw_key);
    if (r.variant_key) keys.add(r.variant_key);
  }
  return [...keys];
}

export async function deleteReviewById(
  client: pg.PoolClient,
  reviewId: string,
  userId: string,
): Promise<string | null> {
  const { rows } = await client.query(
    `DELETE FROM reviews
     WHERE id = $1 AND user_id = $2
     RETURNING place_id`,
    [reviewId, userId],
  );
  if (rows.length === 0) return null;
  return (rows[0] as { place_id: string }).place_id;
}

export async function recalculatePlaceRating(
  client: pg.PoolClient,
  placeId: string,
): Promise<void> {
  await client.query(
    `UPDATE places
     SET
       tb_rating_avg = sub.avg_rating,
       tb_review_count = sub.review_count,
       updated_at = now()
     FROM (
       SELECT AVG(rating)::numeric AS avg_rating, COUNT(*)::int AS review_count
       FROM reviews
       WHERE place_id = $1
     ) sub
     WHERE places.id = $1`,
    [placeId],
  );
}

export async function insertReport(
  db: DbClient,
  input: {
    reviewId: string;
    reporterId: string;
    reason: ReportReason;
    details: string | null;
  },
): Promise<void> {
  try {
    await db.query(
      `INSERT INTO reports (review_id, reporter_id, reason, details)
       VALUES ($1, $2, $3, $4)`,
      [input.reviewId, input.reporterId, input.reason, input.details],
    );
  } catch (err) {
    if (isUniqueViolation(err, 'reports_one_per_user_review')) {
      throw new AppError('already_reported', 409, 'You have already reported this review');
    }
    throw err;
  }
}

export async function insertMediaUpload(
  db: DbClient,
  input: {
    userId: string;
    purpose: MediaPurpose;
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
    sizeBytes: number;
  },
): Promise<MediaUploadRow> {
  const { rows } = await db.query(
    `WITH new_id AS (SELECT uuid_generate_v7() AS id)
     INSERT INTO media_uploads (id, user_id, purpose, content_type, size_bytes, s3_raw_key)
     SELECT id, $1, $2, $3, $4, 'uploads/raw/' || id::text
     FROM new_id
     RETURNING *`,
    [input.userId, input.purpose, input.contentType, input.sizeBytes],
  );
  return mapMediaUploadRow(rows[0] as Record<string, unknown>);
}

export async function getMediaUploadForUser(
  db: DbClient,
  uploadId: string,
  userId: string,
): Promise<{
  upload: MediaUploadRow;
  variants: MediaVariantRecord[];
  reviewId: string | null;
} | null> {
  const { rows } = await db.query(
    `SELECT * FROM media_uploads WHERE id = $1 AND user_id = $2`,
    [uploadId, userId],
  );
  if (rows.length === 0) return null;
  const upload = mapMediaUploadRow(rows[0] as Record<string, unknown>);

  let variants: MediaVariantRecord[] = [];
  let reviewId: string | null = null;

  if (upload.status === 'ready') {
    const varRes = await db.query(
      `SELECT name, s3_key FROM media_upload_variants WHERE upload_id = $1`,
      [uploadId],
    );
    variants = varRes.rows.map((v) => {
      const r = v as { name: 'thumb' | 'medium' | 'large'; s3_key: string };
      return { name: r.name, s3Key: r.s3_key };
    });

    if (upload.purpose === 'review_photo') {
      const rpRes = await db.query(
        `SELECT review_id FROM review_photos WHERE upload_id = $1 LIMIT 1`,
        [uploadId],
      );
      if (rpRes.rows.length > 0) {
        reviewId = (rpRes.rows[0] as { review_id: string }).review_id;
      }
    }
  }

  return { upload, variants, reviewId };
}

export async function transitionUploadToProcessing(
  db: DbClient,
  uploadId: string,
  userId: string,
): Promise<MediaUploadRow | null> {
  const { rows } = await db.query(
    `UPDATE media_uploads
     SET status = 'processing', updated_at = now()
     WHERE id = $1 AND user_id = $2 AND status = 'pending_upload'
     RETURNING *`,
    [uploadId, userId],
  );
  if (rows.length === 0) return null;
  return mapMediaUploadRow(rows[0] as Record<string, unknown>);
}
