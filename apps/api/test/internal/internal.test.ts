import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp } from '../helpers/createTestApp.js';

describe('Internal media callback API (FR-087, FR-105, NFR-008, AC-017)', () => {
  let app: FastifyInstance;
  let userId: string;
  const serviceToken = process.env.MEDIA_SERVICE_TOKEN ?? 'dev-media-service-token-32chars';

  async function seedUpload(status: 'pending_upload' | 'processing' | 'ready' | 'rejected') {
    const id = randomUUID();
    await app.pg.query(
      `INSERT INTO media_uploads (id, user_id, purpose, status, rejection_reason, content_type, size_bytes, s3_raw_key)
       VALUES ($1, $2, 'review_photo', $3, $4, 'image/jpeg', 1024, $5)`,
      [
        id,
        userId,
        status,
        status === 'rejected' ? 'corrupt' : null,
        `uploads/raw/${id}`,
      ],
    );
    return id;
  }

  beforeAll(async () => {
    process.env.MEDIA_SERVICE_TOKEN = serviceToken;
    app = await createTestApp();

    const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
    const { rows } = await app.pg.query(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, 'Internal Test User')
       RETURNING id`,
      [`internal_${suffix}@example.com`, `int_${suffix}`],
    );
    userId = (rows[0] as { id: string }).id;
  });

  afterAll(async () => {
    if (userId) {
      await app.pg.query('DELETE FROM users WHERE id = $1', [userId]);
    }
    await app.close();
  });

  it('returns 401 unauthorized when Bearer service token is missing or invalid', async () => {
    const uploadId = randomUUID();

    const noAuth = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      payload: { uploadId, status: 'rejected', rejectionReason: 'corrupt' },
    });
    expect(noAuth.statusCode).toBe(401);
    expect(noAuth.json().code).toBe('unauthorized');

    const badAuth = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: 'Bearer wrong-token' },
      payload: { uploadId, status: 'rejected', rejectionReason: 'corrupt' },
    });
    expect(badAuth.statusCode).toBe(401);
    expect(badAuth.json().code).toBe('unauthorized');
  });

  it('returns 400 validation_failed for invalid body or missing ready/rejected details', async () => {
    const missingVariants = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload: { uploadId: randomUUID(), status: 'ready' },
    });
    expect(missingVariants.statusCode).toBe(400);
    expect(missingVariants.json().code).toBe('validation_failed');

    const missingReason = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload: { uploadId: randomUUID(), status: 'rejected' },
    });
    expect(missingReason.statusCode).toBe(400);
    expect(missingReason.json().code).toBe('validation_failed');
  });

  it('returns 404 not_found when uploadId does not exist', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload: { uploadId: randomUUID(), status: 'rejected', rejectionReason: 'unsafe' },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('not_found');
  });

  it('returns 409 invalid_state for pending_upload or conflicting terminal states', async () => {
    const pendingId = await seedUpload('pending_upload');
    const pendingRes = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload: { uploadId: pendingId, status: 'rejected', rejectionReason: 'corrupt' },
    });
    expect(pendingRes.statusCode).toBe(409);
    expect(pendingRes.json().code).toBe('invalid_state');

    const readyId = await seedUpload('ready');
    const conflictReadyRes = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload: { uploadId: readyId, status: 'rejected', rejectionReason: 'unsafe' },
    });
    expect(conflictReadyRes.statusCode).toBe(409);
    expect(conflictReadyRes.json().code).toBe('invalid_state');

    const rejectedId = await seedUpload('rejected');
    const conflictRejectedRes = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload: {
        uploadId: rejectedId,
        status: 'ready',
        width: 800,
        height: 600,
        variants: [{ name: 'thumb', key: `photos/${rejectedId}/thumb.webp`, width: 320, height: 240, bytes: 100 }],
      },
    });
    expect(conflictRejectedRes.statusCode).toBe(409);
    expect(conflictRejectedRes.json().code).toBe('invalid_state');
  });

  it('transitions processing -> ready idempotently and stores variants', async () => {
    const uploadId = await seedUpload('processing');
    const payload = {
      uploadId,
      status: 'ready',
      width: 1920,
      height: 1080,
      variants: [
        { name: 'thumb', key: `photos/${uploadId}/thumb.webp`, width: 320, height: 180, bytes: 1200 },
        { name: 'medium', key: `photos/${uploadId}/medium.webp`, width: 960, height: 540, bytes: 4500 },
        { name: 'large', key: `photos/${uploadId}/large.webp`, width: 1920, height: 1080, bytes: 9800 },
      ],
    };

    const res1 = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload,
    });
    expect(res1.statusCode).toBe(204);
    expect(res1.headers['cache-control']).toBe('no-store');

    // Idempotent repeat callback must not duplicate variants
    const res2 = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload,
    });
    expect(res2.statusCode).toBe(204);

    const uploadRow = await app.pg.query(
      'SELECT status, width, height, rejection_reason FROM media_uploads WHERE id = $1',
      [uploadId],
    );
    expect(uploadRow.rows[0]).toEqual({
      status: 'ready',
      width: 1920,
      height: 1080,
      rejection_reason: null,
    });

    const variantsRes = await app.pg.query(
      'SELECT name FROM media_upload_variants WHERE upload_id = $1 ORDER BY name',
      [uploadId],
    );
    expect(variantsRes.rows.map((r) => r.name)).toEqual(['large', 'medium', 'thumb']);
  });

  it('transitions processing -> rejected idempotently', async () => {
    const uploadId = await seedUpload('processing');
    const payload = {
      uploadId,
      status: 'rejected',
      rejectionReason: 'unsafe',
    };

    const res1 = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload,
    });
    expect(res1.statusCode).toBe(204);

    const res2 = await app.inject({
      method: 'POST',
      url: '/internal/v1/media/results',
      headers: { authorization: `Bearer ${serviceToken}` },
      payload,
    });
    expect(res2.statusCode).toBe(204);

    const uploadRow = await app.pg.query(
      'SELECT status, rejection_reason FROM media_uploads WHERE id = $1',
      [uploadId],
    );
    expect(uploadRow.rows[0]).toEqual({
      status: 'rejected',
      rejection_reason: 'unsafe',
    });
  });
});
