import { randomUUID } from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '../helpers/createTestApp.js';
import { seedTaxonomy } from '../../../../db/seed/seed.js';

describe('Places routes (FR-008..025, FR-052..060, AC-002, AC-003, AC-018)', () => {
  let app: FastifyInstance;

  // Test fixture IDs cleaned up in afterAll
  const testRunTag = randomUUID().slice(0, 8);
  const placeAId = randomUUID(); // Panaji Fort A (active, historical.fort + nature.viewpoint)
  const placeBId = randomUUID(); // Panaji Beach B (active, nature.beach)
  const placeCId = randomUUID(); // Margao Temple C (active, religious.temple)
  const inactivePlaceId = randomUUID(); // Inactive place (never returned)
  const photoHeavyPlaceId = randomUUID(); // Active place with curated + 12 ready + pending + rejected photos
  const testUserId = randomUUID();
  const testReviewIds: string[] = [];
  const testUploadIds: string[] = [];

  let groupIdsBySlug = new Map<string, string>();
  let interestIdsBySlug = new Map<string, string>();
  let categoryIdsBySlug = new Map<string, string>();

  beforeAll(async () => {
    app = await createTestApp();
    const client = await app.pg.connect();

    try {
      await client.query('BEGIN');
      const maps = await seedTaxonomy(client);
      groupIdsBySlug = maps.groupIdsBySlug;
      interestIdsBySlug = maps.interestIdsBySlug;
      categoryIdsBySlug = maps.categoryIdsBySlug;

      // Insert 4 test places with deterministic positions:
      // Reference point for `near`: 15.4900, 73.8200 (Panaji)
      // Place A: ~500m from Panaji (15.4920, 73.8240)
      // Place B: ~2.1km from Panaji (15.5050, 73.8080)
      // Place C: ~27km from Panaji (15.2736, 73.9581) - outside 5km radius, inside 50km
      // Inactive: right at Panaji (15.4900, 73.8200)
      const insertPlace = async (opts: {
        id: string;
        name: string;
        description: string;
        locality: string;
        lat: number;
        lng: number;
        isActive: boolean;
        tbAvg?: number | null;
        tbCount?: number;
        extAvg?: number | null;
        extCount?: number | null;
      }) => {
        await client.query(
          `
          INSERT INTO places (
            id, name, description, address, locality, region_id,
            geom, opening_hours, arrival_radius_m, is_active,
            tb_rating_avg, tb_review_count,
            external_rating_avg, external_rating_count, external_rating_source, external_rating_as_of
          )
          VALUES (
            $1::uuid, $2, $3, $4, $5, 'goa',
            ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography,
            $8::jsonb, 75, $9,
            $10, $11, $12, $13, $14, $15::date
          )
          `,
          [
            opts.id,
            opts.name,
            opts.description,
            `${opts.locality}, Goa`,
            opts.locality,
            opts.lng,
            opts.lat,
            JSON.stringify({ periods: [{ day: 1, opens: '09:00', closes: '18:00' }] }),
            opts.isActive,
            opts.tbAvg ?? null,
            opts.tbCount ?? 0,
            opts.extAvg ?? 4.5,
            opts.extCount ?? 100,
            opts.extAvg !== null ? 'google' : null,
            opts.extAvg !== null ? '2026-01-10' : null,
          ],
        );
      };

      await insertPlace({
        id: placeAId,
        name: `[${testRunTag}] Alpha Fort`,
        description: `Historic coastal fort ${testRunTag}`,
        locality: 'Panaji',
        lat: 15.4920,
        lng: 73.8240,
        isActive: true,
        tbAvg: 4.8,
        tbCount: 12,
        extAvg: 4.3,
        extCount: 250,
      });

      await insertPlace({
        id: placeBId,
        name: `[${testRunTag}] Bravo Beach`,
        description: `Sandy coastal stretch ${testRunTag}`,
        locality: 'Miramar',
        lat: 15.5050,
        lng: 73.8080,
        isActive: true,
      });

      await insertPlace({
        id: placeCId,
        name: `[${testRunTag}] Charlie Temple`,
        description: `Quiet hilltop shrine near ${testRunTag}`,
        locality: 'Margao',
        lat: 15.2736,
        lng: 73.9581,
        isActive: true,
      });

      await insertPlace({
        id: inactivePlaceId,
        name: `[${testRunTag}] Closed Inactive Place`,
        description: `Should never appear ${testRunTag}`,
        locality: 'Panaji',
        lat: 15.4900,
        lng: 73.8200,
        isActive: false,
      });

      await insertPlace({
        id: photoHeavyPlaceId,
        name: `[${testRunTag}] Delta Gallery`,
        description: `Gallery with many photos ${testRunTag}`,
        locality: 'Panaji',
        lat: 15.4980,
        lng: 73.8290,
        isActive: true,
      });

      const linkType = async (placeId: string, typeSlug: string) => {
        await client.query(
          `INSERT INTO place_categories (place_id, category_id) VALUES ($1::uuid, $2::uuid)`,
          [placeId, categoryIdsBySlug.get(typeSlug)!],
        );
        await client.query(
          `INSERT INTO place_interests (place_id, interest_id) VALUES ($1::uuid, $2::uuid)`,
          [placeId, interestIdsBySlug.get(typeSlug)!],
        );
      };

      await linkType(placeAId, 'fort');
      await linkType(placeAId, 'viewpoint');
      await linkType(placeBId, 'beach');
      await linkType(placeCId, 'temple');
      await linkType(inactivePlaceId, 'fort');
      await linkType(photoHeavyPlaceId, 'art_gallery');

      // Curated photo on Place A & PhotoHeavyPlace
      await client.query(
        `
        INSERT INTO curated_photos (
          id, place_id, source, thumb_url, medium_url, large_url, width, height, credit, sort_order, created_at
        )
        VALUES
          ($1::uuid, $2::uuid, 'curated',
           'https://cdn.travelbuddy.example/curated/a/thumb.webp',
           'https://cdn.travelbuddy.example/curated/a/medium.webp',
           'https://cdn.travelbuddy.example/curated/a/large.webp',
           1200, 800, 'Curated Credit', 0, now() - interval '30 days'),
          ($3::uuid, $4::uuid, 'curated',
           'https://cdn.travelbuddy.example/curated/d/thumb.webp',
           'https://cdn.travelbuddy.example/curated/d/medium.webp',
           'https://cdn.travelbuddy.example/curated/d/large.webp',
           1200, 800, 'Oldest Curated', 0, now() - interval '20 days')
        `,
        [randomUUID(), placeAId, randomUUID(), photoHeavyPlaceId],
      );

      // Test user + reviews + 12 ready + 1 pending + 1 rejected community photos on photoHeavyPlaceId
      await client.query(
        `
        INSERT INTO users (id, email, username, display_name)
        VALUES ($1::uuid, $2, $3, 'Photo Reviewer')
        `,
        [testUserId, `places_${testRunTag}@example.com`, `places_${testRunTag}`],
      );

      const revId = randomUUID();
      testReviewIds.push(revId);
      await client.query(
        `
        INSERT INTO reviews (id, place_id, user_id, rating, body)
        VALUES ($1::uuid, $2::uuid, $3::uuid, 5, 'Great gallery!')
        `,
        [revId, photoHeavyPlaceId, testUserId],
      );

      // 12 ready community photos (with staggered created_at)
      for (let i = 1; i <= 12; i++) {
        const uploadId = randomUUID();
        testUploadIds.push(uploadId);
        await client.query(
          `
          INSERT INTO media_uploads (id, user_id, purpose, status, content_type, size_bytes, s3_raw_key, width, height)
          VALUES ($1::uuid, $2::uuid, 'review_photo', 'ready', 'image/webp', 12000, $3, 1280, 960)
          `,
          [uploadId, testUserId, `raw/${uploadId}`],
        );
        for (const variant of ['thumb', 'medium', 'large']) {
          await client.query(
            `
            INSERT INTO media_upload_variants (id, upload_id, name, s3_key, width, height, bytes)
            VALUES ($1::uuid, $2::uuid, $3, $4, 640, 480, 5000)
            `,
            [randomUUID(), uploadId, variant, `photos/${uploadId}/${variant}.webp`],
          );
        }
        await client.query(
          `
          INSERT INTO review_photos (id, review_id, upload_id, sort_order, created_at)
          VALUES ($1::uuid, $2::uuid, $3::uuid, $4, now() - ($5 || ' hours')::interval)
          `,
          [randomUUID(), revId, uploadId, i, String(15 - i)], // i=12 is newest (-3 hours), i=1 is oldest (-14 hours)
        );
      }

      // 1 pending_upload and 1 rejected photo (must never appear in Place.photos)
      for (const status of ['pending_upload', 'rejected'] as const) {
        const uploadId = randomUUID();
        testUploadIds.push(uploadId);
        await client.query(
          `
          INSERT INTO media_uploads (id, user_id, purpose, status, rejection_reason, content_type, size_bytes, s3_raw_key, width, height)
          VALUES ($1::uuid, $2::uuid, 'review_photo', $3, $4, 'image/webp', 12000, $5, 1280, 960)
          `,
          [
            uploadId,
            testUserId,
            status,
            status === 'rejected' ? 'unsafe' : null,
            `raw/${uploadId}`,
          ],
        );
        await client.query(
          `
          INSERT INTO review_photos (id, review_id, upload_id, sort_order, created_at)
          VALUES ($1::uuid, $2::uuid, $3::uuid, 99, now())
          `,
          [randomUUID(), revId, uploadId],
        );
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    const client = await app.pg.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM places WHERE id = ANY($1::uuid[])', [
        [placeAId, placeBId, placeCId, inactivePlaceId, photoHeavyPlaceId],
      ]);
      await client.query('DELETE FROM users WHERE id = $1::uuid', [testUserId]);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    await app.close();
  });

  describe('GET /v1/places', () => {
    it('FR-008/AC-002: returns active places with Cache-Control: no-store and excludes inactive places', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/places?q=${encodeURIComponent(testRunTag)}`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.json<{
        items: Array<{
          id: string;
          openingHours?: { periods: Array<{ day: number; opens: string; closes: string }> } | null;
        }>;
        nextCursor: string | null;
      }>();
      const ids = body.items.map((p) => p.id);

      expect(ids).toContain(placeAId);
      expect(ids).toContain(placeBId);
      expect(ids).toContain(placeCId);
      expect(ids).toContain(photoHeavyPlaceId);
      expect(ids).not.toContain(inactivePlaceId);
      expect(body.nextCursor).toBeNull();
      const placeAItem = body.items.find((p) => p.id === placeAId);
      expect(placeAItem?.openingHours?.periods).toHaveLength(1);
    });

    it('paginates deterministically with cursor across multiple pages (name sort & q sort)', async () => {
      const seen = new Set<string>();
      let cursor: string | null = null;
      let pages = 0;

      do {
        const qs = new URLSearchParams({ q: testRunTag, limit: '2' });
        if (cursor) qs.set('cursor', cursor);

        const res = await app.inject({ method: 'GET', url: `/v1/places?${qs.toString()}` });
        expect(res.statusCode).toBe(200);
        const page = res.json<{ items: Array<{ id: string; name: string }>; nextCursor: string | null }>();
        for (const item of page.items) {
          expect(seen.has(item.id)).toBe(false);
          seen.add(item.id);
        }
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== null);

      expect(pages).toBe(2);
      expect(seen.size).toBe(4);
    });

    it('FR-014/FR-015/FR-016/BR-009: sorts by straightLineM ascending with near and filters by radiusM', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/places?q=${encodeURIComponent(testRunTag)}&near=15.4900,73.8200&radiusM=5000`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{
        items: Array<{ id: string; straightLineM?: number }>;
      }>();

      const ids = body.items.map((p) => p.id);
      expect(ids).toEqual([placeAId, photoHeavyPlaceId, placeBId]);
      expect(ids).not.toContain(placeCId);
      expect(ids).not.toContain(inactivePlaceId);
      expect(body.items[0]!.straightLineM!).toBeLessThan(body.items[1]!.straightLineM!);
      expect(body.items[1]!.straightLineM!).toBeLessThan(body.items[2]!.straightLineM!);
    });

    it('FR-015: filters by bbox and rejects malformed/oversized bbox with 400 invalid_bbox', async () => {
      // Panaji-only bbox (excludes Margao placeCId at 15.2736,73.9581)
      const ok = await app.inject({
        method: 'GET',
        url: `/v1/places?q=${encodeURIComponent(testRunTag)}&bbox=73.79,15.48,73.84,15.52`,
      });
      expect(ok.statusCode).toBe(200);
      const ids = ok.json<{ items: Array<{ id: string }> }>().items.map((p) => p.id);
      expect(ids).toContain(placeAId);
      expect(ids).toContain(placeBId);
      expect(ids).not.toContain(placeCId);

      const bad = await app.inject({
        method: 'GET',
        url: '/v1/places?bbox=60,10,80,25',
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().code).toBe('invalid_bbox');
    });

    it('FR-018/FR-021/FR-023/AC-003: filters by repeatable groupId and interestId', async () => {
      const historicalGroupId = groupIdsBySlug.get('historical')!;
      const religiousGroupId = groupIdsBySlug.get('religious')!;
      const beachInterestId = interestIdsBySlug.get('beach')!;

      const byGroups = await app.inject({
        method: 'GET',
        url: `/v1/places?q=${encodeURIComponent(testRunTag)}&groupId=${historicalGroupId}&groupId=${religiousGroupId}`,
      });
      expect(byGroups.statusCode).toBe(200);
      const groupMatchedIds = byGroups.json<{ items: Array<{ id: string }> }>().items.map((p) => p.id);
      expect(groupMatchedIds).toContain(placeAId);
      expect(groupMatchedIds).toContain(placeCId);
      expect(groupMatchedIds).not.toContain(placeBId);

      const byInterest = await app.inject({
        method: 'GET',
        url: `/v1/places?q=${encodeURIComponent(testRunTag)}&interestId=${beachInterestId}`,
      });
      expect(byInterest.statusCode).toBe(200);
      const interestMatchedIds = byInterest.json<{ items: Array<{ id: string }> }>().items.map((p) => p.id);
      expect(interestMatchedIds).toEqual([placeBId]);
    });

    it('returns 400 validation_failed for radiusM without near, invalid cursor, or unknown query params', async () => {
      const noNear = await app.inject({ method: 'GET', url: '/v1/places?radiusM=1000' });
      expect(noNear.statusCode).toBe(400);
      expect(noNear.json().code).toBe('validation_failed');

      const badCursor = await app.inject({ method: 'GET', url: '/v1/places?cursor=invalid-cursor' });
      expect(badCursor.statusCode).toBe(400);
      expect(badCursor.json().code).toBe('validation_failed');

      const extraParam = await app.inject({ method: 'GET', url: '/v1/places?foo=bar' });
      expect(extraParam.statusCode).toBe(400);
      expect(extraParam.json().code).toBe('validation_failed');
    });
  });

  describe('GET /v1/places/markers', () => {
    it('FR-052/FR-053/FR-058/FR-059: returns lightweight markers inside bbox excluding inactive places', async () => {
      const historicalGroupId = groupIdsBySlug.get('historical')!;
      const res = await app.inject({
        method: 'GET',
        url: `/v1/places/markers?bbox=73.79,15.48,73.84,15.52&groupId=${historicalGroupId}`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const items = res.json<{ items: Array<{ id: string; groupId: string | null }> }>().items;
      const matchA = items.find((m) => m.id === placeAId);
      expect(matchA).toBeDefined();
      expect(matchA!.groupId).toBe(historicalGroupId);
      expect(items.find((m) => m.id === inactivePlaceId)).toBeUndefined();
    });

    it('returns 400 validation_failed when bbox is missing and 400 invalid_bbox when malformed', async () => {
      const missing = await app.inject({ method: 'GET', url: '/v1/places/markers' });
      expect(missing.statusCode).toBe(400);
      expect(missing.json().code).toBe('validation_failed');

      const malformed = await app.inject({ method: 'GET', url: '/v1/places/markers?bbox=bad' });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.json().code).toBe('invalid_bbox');
    });
  });

  describe('GET /v1/places/:placeId', () => {
    it('FR-011..013/AC-003/AC-018: returns full place details, distinguishes TravelBuddy vs external rating, and handles ETag', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/places/${placeAId}`,
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('private, max-age=60');
      const etag = res.headers['etag'] as string;
      expect(etag).toBeDefined();

      const body = res.json<{
        id: string;
        categories: Array<{ slug: string; groupId: string }>;
        interests: Array<{ slug: string }>;
        rating: {
          travelbuddy: { average: number | null; count: number };
          external: { average: number; count: number; source: string; asOf: string } | null;
        };
        openingHours: { periods: Array<{ day: number; opens: string; closes: string }> } | null;
        thumbnailUrl: string | null;
        photos: Array<{ id: string; source: string }>;
      }>();

      expect(body.id).toBe(placeAId);
      expect(body.categories.map((c) => c.slug).sort()).toEqual(['fort', 'viewpoint']);
      expect(body.categories.find((c) => c.slug === 'fort')!.groupId).toBe(
        groupIdsBySlug.get('historical'),
      );
      expect(body.interests.map((i) => i.slug).sort()).toEqual(['fort', 'viewpoint']);
      expect(body.rating.travelbuddy).toEqual({ average: 4.8, count: 12 });
      expect(body.rating.external).toEqual({
        average: 4.3,
        count: 250,
        source: 'google',
        asOf: '2026-01-10',
      });
      expect(body.openingHours?.periods).toHaveLength(1);
      expect(body.thumbnailUrl).toBe('https://cdn.travelbuddy.example/curated/a/thumb.webp');
      expect(body.photos).toHaveLength(1);

      const notModified = await app.inject({
        method: 'GET',
        url: `/v1/places/${placeAId}`,
        headers: { 'if-none-match': etag },
      });
      expect(notModified.statusCode).toBe(304);
    });

    it('caps Place.photos to 10 newest ready photos and excludes pending/rejected uploads', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/v1/places/${photoHeavyPlaceId}`,
      });

      expect(res.statusCode).toBe(200);
      const body = res.json<{
        photos: Array<{ id: string; source: string; reviewId: string | null }>;
      }>();

      // 1 curated (20 days ago) + 12 ready community (3..14 hours ago) + 2 pending/rejected (now)
      // Must return strictly the 10 newest ready community photos (excluding curated #13 and pending/rejected)
      expect(body.photos).toHaveLength(10);
      for (const photo of body.photos) {
        expect(photo.source).toBe('community');
        expect(photo.reviewId).toBe(testReviewIds[0]);
      }
      // Verify newest ready upload (i=12 -> testUploadIds[11]) is first and oldest included is i=3 -> testUploadIds[2]
      expect(body.photos[0]!.id).toBe(testUploadIds[11]);
      expect(body.photos[9]!.id).toBe(testUploadIds[2]);
    });

    it('returns 404 not_found for inactive or nonexistent placeId, and 400 validation_failed for invalid UUID', async () => {
      const inactive = await app.inject({
        method: 'GET',
        url: `/v1/places/${inactivePlaceId}`,
      });
      expect(inactive.statusCode).toBe(404);
      expect(inactive.json().code).toBe('not_found');

      const missing = await app.inject({
        method: 'GET',
        url: `/v1/places/${randomUUID()}`,
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().code).toBe('not_found');

      const badId = await app.inject({
        method: 'GET',
        url: '/v1/places/not-a-uuid',
      });
      expect(badId.statusCode).toBe(400);
      expect(badId.json().code).toBe('validation_failed');
    });
  });
});
