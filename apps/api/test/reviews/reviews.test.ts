import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../helpers/createTestApp.js';

describe('Reviews & Media Uploads API (FR-084..095, FR-105..106, NFR-008, AC-016..018)', () => {
  let app: FastifyInstance;
  const createdUserIds: string[] = [];
  const createdPlaceIds: string[] = [];

  // Controlled in-memory S3 mock state
  const existingS3Keys = new Set<string>();
  const deletedS3Keys: string[] = [];

  let userAId: string;
  let userBId: string;
  let userAToken: string;
  let userBToken: string;
  let activePlaceId: string;
  let inactivePlaceId: string;
  let curatedPhotoId: string;

  async function createTestUser(prefix: string): Promise<{ id: string; token: string; username: string }> {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
    const username = `${prefix}_${suffix}`;
    const email = `${username}@example.com`;
    const { rows } = await app.pg.query(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [email, username, `User ${prefix}`],
    );
    const id = (rows[0] as { id: string }).id;
    createdUserIds.push(id);
    const token = app.jwt.sign({ sub: id });
    return { id, token, username };
  }

  async function createTestPlace(isActive = true): Promise<string> {
    const { rows } = await app.pg.query(
      `INSERT INTO places (
         name, locality, geom, is_active,
         external_rating_avg, external_rating_count, external_rating_source, external_rating_as_of
       )
       VALUES (
         $1, 'Panjim', ST_SetSRID(ST_MakePoint(73.8278, 15.4909), 4326)::geography, $2,
         4.3, 120, 'google', '2026-01-01'
       )
       RETURNING id`,
      [`Test Place ${randomUUID().slice(0, 8)}`, isActive],
    );
    const id = (rows[0] as { id: string }).id;
    createdPlaceIds.push(id);
    return id;
  }

  async function createCompletedUpload(
    token: string,
    purpose: 'review_photo' | 'profile_image' = 'review_photo',
    markReady = false,
  ): Promise<string> {
    const ticketRes = await app.inject({
      method: 'POST',
      url: '/v1/media/uploads',
      headers: { authorization: `Bearer ${token}` },
      payload: {
        contentType: 'image/jpeg',
        sizeBytes: 1024,
        purpose,
      },
    });
    expect(ticketRes.statusCode).toBe(201);
    const uploadId = ticketRes.json().upload.id as string;
    existingS3Keys.add(`uploads/raw/${uploadId}`);

    const completeRes = await app.inject({
      method: 'POST',
      url: `/v1/media/uploads/${uploadId}/complete`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(completeRes.statusCode).toBe(202);

    if (markReady) {
      const folder = purpose === 'profile_image' ? 'avatars' : 'photos';
      const variants =
        purpose === 'profile_image'
          ? [
              { name: 'thumb', key: `${folder}/${uploadId}/thumb.webp`, width: 64, height: 64, bytes: 200 },
              { name: 'medium', key: `${folder}/${uploadId}/medium.webp`, width: 256, height: 256, bytes: 500 },
            ]
          : [
              { name: 'thumb', key: `${folder}/${uploadId}/thumb.webp`, width: 320, height: 240, bytes: 300 },
              { name: 'medium', key: `${folder}/${uploadId}/medium.webp`, width: 960, height: 720, bytes: 900 },
              { name: 'large', key: `${folder}/${uploadId}/large.webp`, width: 1920, height: 1440, bytes: 1800 },
            ];
      const cbRes = await app.inject({
        method: 'POST',
        url: '/internal/v1/media/results',
        headers: { authorization: `Bearer ${process.env.MEDIA_SERVICE_TOKEN}` },
        payload: {
          uploadId,
          status: 'ready',
          width: purpose === 'profile_image' ? 256 : 1920,
          height: purpose === 'profile_image' ? 256 : 1440,
          variants,
        },
      });
      expect(cbRes.statusCode).toBe(204);
    }

    return uploadId;
  }

  beforeAll(async () => {
    app = await createTestApp();

    // Stub app.storage per AGENTS.md §3 & §4
    Object.assign(app.storage, {
      async generatePresignedPut(
        key: string,
        contentType: string,
        contentLength: number,
      ) {
        return {
          url: `http://localhost:9000/travelbuddy-media/${key}?presigned=1`,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(contentLength),
          },
        };
      },
      async headObject(key: string) {
        if (!existingS3Keys.has(key)) return null;
        return { contentLength: 1024 };
      },
      async deleteObject(key: string) {
        deletedS3Keys.push(key);
        existingS3Keys.delete(key);
      },
    });

    const userA = await createTestUser('rev_a');
    const userB = await createTestUser('rev_b');
    userAId = userA.id;
    userBId = userB.id;
    userAToken = userA.token;
    userBToken = userB.token;

    activePlaceId = await createTestPlace(true);
    inactivePlaceId = await createTestPlace(false);

    const cpRes = await app.pg.query(
      `INSERT INTO curated_photos (place_id, thumb_url, medium_url, large_url, width, height, credit)
       VALUES ($1, 'http://cdn.local/curated/t.webp', 'http://cdn.local/curated/m.webp', 'http://cdn.local/curated/l.webp', 1200, 800, 'Goa Tourism')
       RETURNING id`,
      [activePlaceId],
    );
    curatedPhotoId = (cpRes.rows[0] as { id: string }).id;
  });

  beforeEach(() => {
    deletedS3Keys.length = 0;
  });

  afterAll(async () => {
    if (createdPlaceIds.length > 0) {
      await app.pg.query('DELETE FROM places WHERE id = ANY($1::uuid[])', [createdPlaceIds]);
    }
    if (createdUserIds.length > 0) {
      await app.pg.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
    }
    await app.close();
  });

  describe('Media upload endpoints (FR-087, FR-105, NFR-008, AC-017)', () => {
    it('POST /v1/media/uploads returns 401 when unauthenticated', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        payload: { contentType: 'image/jpeg', sizeBytes: 1024, purpose: 'review_photo' },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('unauthorized');
    });

    it('POST /v1/media/uploads enforces 400 validation_failed, 415 unsupported_media_type, and 413 payload_too_large', async () => {
      const badShape = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { contentType: 'image/jpeg', sizeBytes: 0, purpose: 'review_photo' },
      });
      expect(badShape.statusCode).toBe(400);
      expect(badShape.json().code).toBe('validation_failed');

      const badMime = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { contentType: 'image/gif', sizeBytes: 1024, purpose: 'review_photo' },
      });
      expect(badMime.statusCode).toBe(415);
      expect(badMime.json().code).toBe('unsupported_media_type');

      const tooLargeProfile = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { contentType: 'image/png', sizeBytes: 5 * 1024 * 1024 + 1, purpose: 'profile_image' },
      });
      expect(tooLargeProfile.statusCode).toBe(413);
      expect(tooLargeProfile.json().code).toBe('payload_too_large');

      const tooLargeReview = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { contentType: 'image/webp', sizeBytes: 8 * 1024 * 1024 + 1, purpose: 'review_photo' },
      });
      expect(tooLargeReview.statusCode).toBe(413);
      expect(tooLargeReview.json().code).toBe('payload_too_large');
    });

    it('POST /v1/media/uploads -> complete -> GET lifecycle works and is idempotent', async () => {
      const ticketRes = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { contentType: 'image/webp', sizeBytes: 2048, purpose: 'review_photo' },
      });
      expect(ticketRes.statusCode).toBe(201);
      expect(ticketRes.headers['cache-control']).toBe('no-store');
      const ticketBody = ticketRes.json();
      expect(ticketBody.upload.status).toBe('pending_upload');
      expect(ticketBody.put.headers['Content-Type']).toBe('image/webp');
      expect(ticketBody.put.headers['Content-Length']).toBe('2048');

      const uploadId = ticketBody.upload.id as string;

      // Complete before S3 object exists -> 409 upload_not_found_in_storage
      const missingS3Res = await app.inject({
        method: 'POST',
        url: `/v1/media/uploads/${uploadId}/complete`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(missingS3Res.statusCode).toBe(409);
      expect(missingS3Res.json().code).toBe('upload_not_found_in_storage');

      // Other user gets 404
      const otherGet = await app.inject({
        method: 'GET',
        url: `/v1/media/uploads/${uploadId}`,
        headers: { authorization: `Bearer ${userBToken}` },
      });
      expect(otherGet.statusCode).toBe(404);

      // Put raw object and complete twice (idempotent, single Redis stream job)
      existingS3Keys.add(`uploads/raw/${uploadId}`);
      const beforeLen = await app.redis.xlen('media:jobs');

      const complete1 = await app.inject({
        method: 'POST',
        url: `/v1/media/uploads/${uploadId}/complete`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(complete1.statusCode).toBe(202);
      expect(complete1.json().status).toBe('processing');

      const afterFirstLen = await app.redis.xlen('media:jobs');
      expect(afterFirstLen).toBe(beforeLen + 1);

      const entries = await app.redis.xrevrange('media:jobs', '+', '-', 'COUNT', 1);
      const payloadStr = entries[0][1][1];
      const jobPayload = JSON.parse(payloadStr);
      expect(jobPayload).toEqual({
        uploadId,
        purpose: 'review_photo',
        bucket: process.env.S3_BUCKET ?? 'travelbuddy-media',
        rawKey: `uploads/raw/${uploadId}`,
        declaredContentType: 'image/webp',
        declaredSizeBytes: 2048,
        attempt: 1,
      });

      const complete2 = await app.inject({
        method: 'POST',
        url: `/v1/media/uploads/${uploadId}/complete`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(complete2.statusCode).toBe(202);
      expect(await app.redis.xlen('media:jobs')).toBe(afterFirstLen);

      const getRes = await app.inject({
        method: 'GET',
        url: `/v1/media/uploads/${uploadId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.json().status).toBe('processing');
    });
  });

  describe('Reviews CRUD, ratings, photos, and reports (FR-084..095, FR-106, AC-016..018, AC-020)', () => {
    it('creates, reads, edits, reports, and deletes reviews with rating recalculation and S3 cleanup', async () => {
      // Set userA avatar (processing first, then ready later)
      const avatarUploadId = await createCompletedUpload(userAToken, 'profile_image', false);
      await app.pg.query('UPDATE users SET avatar_upload_id = $1 WHERE id = $2', [
        avatarUploadId,
        userAId,
      ]);

      // Create an uncompleted upload, profile upload, and review_photo uploads
      const pendingTicket = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { contentType: 'image/jpeg', sizeBytes: 512, purpose: 'review_photo' },
      });
      const pendingUploadId = pendingTicket.json().upload.id as string;

      const userBUploadId = await createCompletedUpload(userBToken, 'review_photo', true);
      const photo1UploadId = await createCompletedUpload(userAToken, 'review_photo', false);
      const photo2UploadId = await createCompletedUpload(userAToken, 'review_photo', true);

      // 401 unauthenticated POST review
      const unauthPost = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        payload: { rating: 5 },
      });
      expect(unauthPost.statusCode).toBe(401);

      // 400 validation_failed (>5 photos)
      const tooManyOnPost = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          rating: 5,
          photoUploadIds: [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()],
        },
      });
      expect(tooManyOnPost.statusCode).toBe(400);
      expect(tooManyOnPost.json().code).toBe('validation_failed');

      // 404 on inactive or missing place
      const inactivePost = await app.inject({
        method: 'POST',
        url: `/v1/places/${inactivePlaceId}/reviews`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { rating: 4 },
      });
      expect(inactivePost.statusCode).toBe(404);

      // 422 invalid_upload (uncompleted upload, wrong purpose, other user's upload)
      for (const badId of [pendingUploadId, avatarUploadId, userBUploadId]) {
        const badUploadRes = await app.inject({
          method: 'POST',
          url: `/v1/places/${activePlaceId}/reviews`,
          headers: { authorization: `Bearer ${userAToken}` },
          payload: { rating: 5, photoUploadIds: [badId] },
        });
        expect(badUploadRes.statusCode).toBe(422);
        expect(badUploadRes.json().code).toBe('invalid_upload');
      }

      // 201 create review with Idempotency-Key (attaching 1 processing + 1 ready photo)
      const idemKey = `idem-${randomUUID()}`;
      const createRes1 = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        headers: {
          authorization: `Bearer ${userAToken}`,
          'idempotency-key': idemKey,
        },
        payload: {
          rating: 5,
          body: 'Amazing heritage fort!',
          photoUploadIds: [photo1UploadId, photo2UploadId],
        },
      });
      expect(createRes1.statusCode).toBe(201);
      const reviewA = createRes1.json();
      expect(reviewA.rating).toBe(5);
      expect(reviewA.isMine).toBe(true);
      expect(reviewA.author.avatarUrl).toBeNull(); // avatar still processing
      expect(reviewA.photos).toHaveLength(1); // only ready photo2 visible
      expect(reviewA.photos[0].id).toBe(photo2UploadId);
      expect(reviewA.photos[0].reviewId).toBe(reviewA.id);

      // Idempotency replay returns same 201 review instead of 409
      const createReplay = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        headers: {
          authorization: `Bearer ${userAToken}`,
          'idempotency-key': idemKey,
        },
        payload: { rating: 5, body: 'Amazing heritage fort!' },
      });
      expect(createReplay.statusCode).toBe(201);
      expect(createReplay.json().id).toBe(reviewA.id);

      // Duplicate review without same idempotency key -> 409 review_exists
      const dupRes = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { rating: 4 },
      });
      expect(dupRes.statusCode).toBe(409);
      expect(dupRes.json().code).toBe('review_exists');

      // Check place rating updated (BR-016: external untouched)
      const placeCheck1 = await app.pg.query(
        'SELECT tb_rating_avg, tb_review_count, external_rating_avg, external_rating_count FROM places WHERE id = $1',
        [activePlaceId],
      );
      expect(Number(placeCheck1.rows[0].tb_rating_avg)).toBe(5);
      expect(placeCheck1.rows[0].tb_review_count).toBe(1);
      expect(Number(placeCheck1.rows[0].external_rating_avg)).toBe(4.3);
      expect(placeCheck1.rows[0].external_rating_count).toBe(120);

      // Mark photo1 and avatar ready via internal callback -> immediately visible
      for (const [uid, purpose] of [
        [photo1UploadId, 'review_photo'],
        [avatarUploadId, 'profile_image'],
      ] as const) {
        const cb = await app.inject({
          method: 'POST',
          url: '/internal/v1/media/results',
          headers: { authorization: `Bearer ${process.env.MEDIA_SERVICE_TOKEN}` },
          payload: {
            uploadId: uid,
            status: 'ready',
            width: 800,
            height: 600,
            variants: [
              {
                name: 'thumb',
                key: `${purpose === 'profile_image' ? 'avatars' : 'photos'}/${uid}/thumb.webp`,
                width: 64,
                height: 64,
                bytes: 100,
              },
              {
                name: 'medium',
                key: `${purpose === 'profile_image' ? 'avatars' : 'photos'}/${uid}/medium.webp`,
                width: 256,
                height: 256,
                bytes: 200,
              },
              ...(purpose === 'review_photo'
                ? [{ name: 'large', key: `photos/${uid}/large.webp`, width: 800, height: 600, bytes: 400 }]
                : []),
            ],
          },
        });
        expect(cb.statusCode).toBe(204);
      }

      // User B creates a rating=3 review
      const reviewBRes = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { rating: 3, body: 'Crowded on weekends' },
      });
      expect(reviewBRes.statusCode).toBe(201);
      const reviewB = reviewBRes.json();

      // GET /v1/places/:placeId/reviews (public -> isMine false; sorted rating_asc; paginated)
      const listPublic = await app.inject({
        method: 'GET',
        url: `/v1/places/${activePlaceId}/reviews?sort=rating_asc&limit=1`,
      });
      expect(listPublic.statusCode).toBe(200);
      const page1 = listPublic.json();
      expect(page1.items).toHaveLength(1);
      expect(page1.items[0].id).toBe(reviewB.id);
      expect(page1.items[0].isMine).toBe(false);
      expect(page1.nextCursor).not.toBeNull();

      const listPage2 = await app.inject({
        method: 'GET',
        url: `/v1/places/${activePlaceId}/reviews?sort=rating_asc&limit=1&cursor=${encodeURIComponent(page1.nextCursor)}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(listPage2.statusCode).toBe(200);
      const page2 = listPage2.json();
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0].id).toBe(reviewA.id);
      expect(page2.items[0].isMine).toBe(true);
      expect(page2.items[0].author.avatarUrl).toContain(`/avatars/${avatarUploadId}/medium.webp`);
      expect(page2.items[0].photos.map((p: { id: string }) => p.id)).toEqual([
        photo1UploadId,
        photo2UploadId,
      ]);
      expect(page2.nextCursor).toBeNull();

      // GET /v1/places/:placeId/photos (ready community + curated, newest first)
      const photosRes = await app.inject({
        method: 'GET',
        url: `/v1/places/${activePlaceId}/photos?limit=2`,
      });
      expect(photosRes.statusCode).toBe(200);
      const photosPage1 = photosRes.json();
      expect(photosPage1.items).toHaveLength(2);
      expect(photosPage1.nextCursor).not.toBeNull();

      const photosRes2 = await app.inject({
        method: 'GET',
        url: `/v1/places/${activePlaceId}/photos?limit=2&cursor=${encodeURIComponent(photosPage1.nextCursor)}`,
      });
      expect(photosRes2.statusCode).toBe(200);
      const photosPage2 = photosRes2.json();
      expect(photosPage2.items).toHaveLength(1);
      const allPhotoIds = [...photosPage1.items, ...photosPage2.items].map((p: { id: string }) => p.id);
      expect(allPhotoIds).toContain(curatedPhotoId);
      expect(allPhotoIds).toContain(photo1UploadId);
      expect(allPhotoIds).toContain(photo2UploadId);

      // PATCH /v1/reviews/:reviewId — 403 when called by non-author (FR-095)
      const forbiddenPatch = await app.inject({
        method: 'PATCH',
        url: `/v1/reviews/${reviewA.id}`,
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { rating: 1 },
      });
      expect(forbiddenPatch.statusCode).toBe(403);
      expect(forbiddenPatch.json().code).toBe('forbidden');

      // PATCH /v1/reviews/:reviewId — 422 photo_limit_exceeded
      const extraUploads = await Promise.all([
        createCompletedUpload(userAToken, 'review_photo', true),
        createCompletedUpload(userAToken, 'review_photo', true),
        createCompletedUpload(userAToken, 'review_photo', true),
        createCompletedUpload(userAToken, 'review_photo', true),
      ]);
      const limitPatch = await app.inject({
        method: 'PATCH',
        url: `/v1/reviews/${reviewA.id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { addPhotoUploadIds: extraUploads }, // 2 existing + 4 = 6
      });
      expect(limitPatch.statusCode).toBe(422);
      expect(limitPatch.json().code).toBe('photo_limit_exceeded');

      // PATCH /v1/reviews/:reviewId — happy path (remove photo1, add 1 photo, clear body, change rating)
      const patchOk = await app.inject({
        method: 'PATCH',
        url: `/v1/reviews/${reviewA.id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          rating: 4,
          body: null,
          removePhotoIds: [photo1UploadId],
          addPhotoUploadIds: [extraUploads[0]],
        },
      });
      expect(patchOk.statusCode).toBe(200);
      expect(patchOk.json().rating).toBe(4);
      expect(patchOk.json().body).toBeNull();
      expect(patchOk.json().photos.map((p: { id: string }) => p.id)).toEqual([
        photo2UploadId,
        extraUploads[0],
      ]);

      // Average should now be (4 + 3) / 2 = 3.5
      const placeCheck2 = await app.pg.query(
        'SELECT tb_rating_avg, tb_review_count FROM places WHERE id = $1',
        [activePlaceId],
      );
      expect(Number(placeCheck2.rows[0].tb_rating_avg)).toBe(3.5);
      expect(placeCheck2.rows[0].tb_review_count).toBe(2);

      // GET /v1/me/reviews
      const myReviews = await app.inject({
        method: 'GET',
        url: '/v1/me/reviews',
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(myReviews.statusCode).toBe(200);
      expect(myReviews.json().items).toHaveLength(1);
      expect(myReviews.json().items[0].id).toBe(reviewA.id);

      // POST /v1/reviews/:reviewId/report -> 202 then 409 already_reported
      const report1 = await app.inject({
        method: 'POST',
        url: `/v1/reviews/${reviewA.id}/report`,
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { reason: 'spam', details: 'Duplicate spam' },
      });
      expect(report1.statusCode).toBe(202);

      const report2 = await app.inject({
        method: 'POST',
        url: `/v1/reviews/${reviewA.id}/report`,
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { reason: 'spam' },
      });
      expect(report2.statusCode).toBe(409);
      expect(report2.json().code).toBe('already_reported');

      // DELETE /v1/reviews/:reviewId — 403 for non-author
      const forbiddenDelete = await app.inject({
        method: 'DELETE',
        url: `/v1/reviews/${reviewA.id}`,
        headers: { authorization: `Bearer ${userBToken}` },
      });
      expect(forbiddenDelete.statusCode).toBe(403);
      expect(forbiddenDelete.json().code).toBe('forbidden');

      // DELETE /v1/reviews/:reviewId — 204 deletes review, cleans up S3 keys, updates place avg
      const deleteA = await app.inject({
        method: 'DELETE',
        url: `/v1/reviews/${reviewA.id}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(deleteA.statusCode).toBe(204);
      expect(deletedS3Keys).toContain(`uploads/raw/${photo2UploadId}`);
      expect(deletedS3Keys).toContain(`photos/${photo2UploadId}/thumb.webp`);
      expect(deletedS3Keys).toContain(`photos/${extraUploads[0]}/large.webp`);

      // Delete remaining review B -> tb_rating_avg returns to null, count = 0
      const deleteB = await app.inject({
        method: 'DELETE',
        url: `/v1/reviews/${reviewB.id}`,
        headers: { authorization: `Bearer ${userBToken}` },
      });
      expect(deleteB.statusCode).toBe(204);

      const placeCheck3 = await app.pg.query(
        'SELECT tb_rating_avg, tb_review_count FROM places WHERE id = $1',
        [activePlaceId],
      );
      expect(placeCheck3.rows[0].tb_rating_avg).toBeNull();
      expect(placeCheck3.rows[0].tb_review_count).toBe(0);
    });

    it('covers remaining 400/401/404/422/429 cases across all review and media routes (AC-016..020)', async () => {
      // Unauthenticated 401 checks
      const unauthChecks = await Promise.all([
        app.inject({ method: 'PATCH', url: `/v1/reviews/${randomUUID()}`, payload: { rating: 3 } }),
        app.inject({ method: 'DELETE', url: `/v1/reviews/${randomUUID()}` }),
        app.inject({ method: 'GET', url: '/v1/me/reviews' }),
        app.inject({ method: 'POST', url: `/v1/reviews/${randomUUID()}/report`, payload: { reason: 'spam' } }),
        app.inject({ method: 'POST', url: `/v1/media/uploads/${randomUUID()}/complete` }),
        app.inject({ method: 'GET', url: `/v1/media/uploads/${randomUUID()}` }),
      ]);
      for (const res of unauthChecks) {
        expect(res.statusCode).toBe(401);
        expect(res.json().code).toBe('unauthorized');
      }

      // 400 validation_failed checks
      const badParams = await Promise.all([
        app.inject({ method: 'GET', url: '/v1/places/not-a-uuid/reviews' }),
        app.inject({ method: 'GET', url: `/v1/places/${activePlaceId}/reviews?sort=invalid` }),
        app.inject({ method: 'GET', url: '/v1/places/not-a-uuid/photos' }),
        app.inject({
          method: 'PATCH',
          url: `/v1/reviews/${randomUUID()}`,
          headers: { authorization: `Bearer ${userAToken}` },
          payload: { rating: 6 },
        }),
        app.inject({
          method: 'GET',
          url: '/v1/me/reviews?limit=100',
          headers: { authorization: `Bearer ${userAToken}` },
        }),
        app.inject({
          method: 'POST',
          url: `/v1/reviews/${randomUUID()}/report`,
          headers: { authorization: `Bearer ${userAToken}` },
          payload: { reason: 'invalid_reason' },
        }),
        app.inject({
          method: 'POST',
          url: '/v1/media/uploads/not-a-uuid/complete',
          headers: { authorization: `Bearer ${userAToken}` },
        }),
        app.inject({
          method: 'GET',
          url: '/v1/media/uploads/not-a-uuid',
          headers: { authorization: `Bearer ${userAToken}` },
        }),
      ]);
      for (const res of badParams) {
        expect(res.statusCode).toBe(400);
        expect(res.json().code).toBe('validation_failed');
      }

      // 404 not_found checks (missing or inactive resources)
      const notFoundChecks = await Promise.all([
        app.inject({ method: 'GET', url: `/v1/places/${inactivePlaceId}/reviews` }),
        app.inject({ method: 'GET', url: `/v1/places/${inactivePlaceId}/photos` }),
        app.inject({
          method: 'PATCH',
          url: `/v1/reviews/${randomUUID()}`,
          headers: { authorization: `Bearer ${userAToken}` },
          payload: { rating: 2 },
        }),
        app.inject({
          method: 'DELETE',
          url: `/v1/reviews/${randomUUID()}`,
          headers: { authorization: `Bearer ${userAToken}` },
        }),
        app.inject({
          method: 'POST',
          url: `/v1/reviews/${randomUUID()}/report`,
          headers: { authorization: `Bearer ${userAToken}` },
          payload: { reason: 'other' },
        }),
        app.inject({
          method: 'POST',
          url: `/v1/media/uploads/${randomUUID()}/complete`,
          headers: { authorization: `Bearer ${userAToken}` },
        }),
      ]);
      for (const res of notFoundChecks) {
        expect(res.statusCode).toBe(404);
        expect(res.json().code).toBe('not_found');
      }

      // PATCH 422 invalid_upload + sort=rating_desc + ready/rejected GET /v1/media/uploads/:id
      const readyPhotoId = await createCompletedUpload(userAToken, 'review_photo', true);
      const readyAvatarId = await createCompletedUpload(userAToken, 'profile_image', true);
      const otherUserUploadId = await createCompletedUpload(userBToken, 'review_photo', true);

      const getReadyPhoto = await app.inject({
        method: 'GET',
        url: `/v1/media/uploads/${readyPhotoId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(getReadyPhoto.statusCode).toBe(200);
      expect(getReadyPhoto.json().status).toBe('ready');
      expect(getReadyPhoto.json().photo.id).toBe(readyPhotoId);

      const getReadyAvatar = await app.inject({
        method: 'GET',
        url: `/v1/media/uploads/${readyAvatarId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(getReadyAvatar.statusCode).toBe(200);
      expect(getReadyAvatar.json().avatarUrls.medium).toContain(`/avatars/${readyAvatarId}/medium.webp`);

      const revRes = await app.inject({
        method: 'POST',
        url: `/v1/places/${activePlaceId}/reviews`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { rating: 4, photoUploadIds: [readyPhotoId] },
      });
      expect(revRes.statusCode).toBe(201);
      const revId = revRes.json().id as string;

      const patchBadUpload = await app.inject({
        method: 'PATCH',
        url: `/v1/reviews/${revId}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { addPhotoUploadIds: [otherUserUploadId] },
      });
      expect(patchBadUpload.statusCode).toBe(422);
      expect(patchBadUpload.json().code).toBe('invalid_upload');

      const sortedDesc = await app.inject({
        method: 'GET',
        url: `/v1/places/${activePlaceId}/reviews?sort=rating_desc`,
      });
      expect(sortedDesc.statusCode).toBe(200);
      expect(sortedDesc.json().items[0].id).toBe(revId);

      // Clean up temporary review
      const del = await app.inject({
        method: 'DELETE',
        url: `/v1/reviews/${revId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(del.statusCode).toBe(204);

      // 429 rate_limited on POST /v1/media/uploads (>20/hr for a single user)
      const rateLimitUser = await createTestUser('rl');
      for (let i = 0; i < 20; i += 1) {
        const okRes = await app.inject({
          method: 'POST',
          url: '/v1/media/uploads',
          headers: { authorization: `Bearer ${rateLimitUser.token}` },
          payload: { contentType: 'image/jpeg', sizeBytes: 512, purpose: 'review_photo' },
        });
        expect(okRes.statusCode).toBe(201);
      }
      const limitedRes = await app.inject({
        method: 'POST',
        url: '/v1/media/uploads',
        headers: { authorization: `Bearer ${rateLimitUser.token}` },
        payload: { contentType: 'image/jpeg', sizeBytes: 512, purpose: 'review_photo' },
      });
      expect(limitedRes.statusCode).toBe(429);
      expect(limitedRes.json().code).toBe('rate_limited');
      expect(limitedRes.headers['retry-after']).toBeDefined();
    });
  });
});
