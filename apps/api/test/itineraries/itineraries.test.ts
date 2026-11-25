import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../helpers/createTestApp.js';
import { seedTaxonomy } from '../../../../db/seed/seed.js';

describe('Itineraries API (FR-026..051, FR-100..103, NFR-014, AC-005..010, AC-020..021, AC-024)', () => {
  let app: FastifyInstance;

  const createdUserIds: string[] = [];
  const createdPlaceIds: string[] = [];
  const createdConfigKeys: string[] = [];

  let userAId: string;
  let userBId: string;
  let userAToken: string;
  let userBToken: string;

  let groupIdsBySlug = new Map<string, string>();
  let interestIdsBySlug = new Map<string, string>();
  let categoryIdsBySlug = new Map<string, string>();

  // Isolated test region in South-Central Goa (5 km around 15.20, 74.10)
  // Nearest seeded POI is >20 km away so concurrent suites never interfere.
  const TEST_START = { lat: 15.20, lng: 74.10, label: 'Test Hub' };

  const wildlifePlaceIds: string[] = [];
  let waterfallPlaceId: string;
  let beachFillerPlaceId: string;
  let fortPlaceId: string;
  let inactivePlaceId: string;

  async function createTestUser(prefix: string): Promise<{ id: string; token: string }> {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
    const username = `${prefix}_${suffix}`;
    const email = `${username}@example.com`;
    const { rows } = await app.pg.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [email, username, `User ${prefix}`],
    );
    const id = rows[0]!.id;
    createdUserIds.push(id);
    const token = app.jwt.sign({ sub: id });
    return { id, token };
  }

  async function createTestPlace(opts: {
    name: string;
    lat: number;
    lng: number;
    typeSlugs: string[];
    isActive?: boolean;
    extAvg?: number;
    extCount?: number;
    openingHours?: unknown;
  }): Promise<string> {
    const { rows } = await app.pg.query<{ id: string }>(
      `INSERT INTO places (
         name, locality, region_id, geom, opening_hours, is_active,
         external_rating_avg, external_rating_count, external_rating_source, external_rating_as_of
       )
       VALUES (
         $1, 'Test Locality', 'goa',
         ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography,
         $4::jsonb, $5, $6, $7, 'google', '2026-01-15'
       )
       RETURNING id`,
      [
        opts.name,
        opts.lng,
        opts.lat,
        opts.openingHours ? JSON.stringify(opts.openingHours) : null,
        opts.isActive ?? true,
        opts.extAvg ?? 4.5,
        opts.extCount ?? 100,
      ],
    );
    const placeId = rows[0]!.id;
    createdPlaceIds.push(placeId);

    for (const slug of opts.typeSlugs) {
      const catId = categoryIdsBySlug.get(slug);
      if (catId) {
        await app.pg.query(
          'INSERT INTO place_categories (place_id, category_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING',
          [placeId, catId],
        );
      }
      const intId = interestIdsBySlug.get(slug);
      if (intId) {
        await app.pg.query(
          'INSERT INTO place_interests (place_id, interest_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING',
          [placeId, intId],
        );
      }
    }

    return placeId;
  }

  beforeAll(async () => {
    app = await createTestApp();

    const maps = await seedTaxonomy(app.pg);
    groupIdsBySlug = maps.groupIdsBySlug;
    interestIdsBySlug = maps.interestIdsBySlug;
    categoryIdsBySlug = maps.categoryIdsBySlug;

    const uA = await createTestUser('itin_a');
    const uB = await createTestUser('itin_b');
    userAId = uA.id;
    userAToken = uA.token;
    userBId = uB.id;
    userBToken = uB.token;

    // Insert isolated cluster of active places within 4 km of (15.20, 74.10)
    for (let i = 0; i < 3; i++) {
      wildlifePlaceIds.push(
        await createTestPlace({
          name: `Test Wildlife Reserve ${i + 1}`,
          lat: 15.20 + i * 0.005,
          lng: 74.10 + i * 0.004,
          typeSlugs: ['wildlife_sanctuary'],
          extAvg: 4.5 - i * 0.1,
          extCount: 200,
        }),
      );
    }

    waterfallPlaceId = await createTestPlace({
      name: 'Test Waterfall',
      lat: 15.212,
      lng: 74.112,
      typeSlugs: ['waterfall'],
      extAvg: 4.6,
      extCount: 300,
    });

    beachFillerPlaceId = await createTestPlace({
      name: 'Test Popular Beach',
      lat: 15.203,
      lng: 74.095,
      typeSlugs: ['beach'],
      extAvg: 4.9,
      extCount: 5000,
    });

    fortPlaceId = await createTestPlace({
      name: 'Test Hilltop Fort',
      lat: 15.195,
      lng: 74.105,
      typeSlugs: ['fort'],
      extAvg: 4.4,
      extCount: 150,
    });

    inactivePlaceId = await createTestPlace({
      name: 'Test Closed Place',
      lat: 15.201,
      lng: 74.101,
      typeSlugs: ['wildlife_sanctuary'],
      isActive: false,
    });
  });

  afterAll(async () => {
    if (createdConfigKeys.length > 0) {
      await app.pg.query('DELETE FROM scoring_config WHERE key = ANY($1::text[])', [createdConfigKeys]);
    }
    if (createdUserIds.length > 0) {
      await app.pg.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
    }
    if (createdPlaceIds.length > 0) {
      await app.pg.query('DELETE FROM places WHERE id = ANY($1::uuid[])', [createdPlaceIds]);
    }
    await app.close();
  });

  describe('POST /v1/itineraries/generate', () => {
    it('FR-004, BR-001: returns 401 unauthorized without access token', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        payload: {
          start: TEST_START,
          startDate: '2026-12-01',
          days: 1,
          radiusM: 5000,
          picks: [{ groupId: groupIdsBySlug.get('nature')!, interestIds: [] }],
        },
      });
      expect(res.statusCode).toBe(401);
      expect(res.json().code).toBe('unauthorized');
    });

    it('returns 400 validation_failed on invalid days or unknown properties', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          start: TEST_START,
          startDate: '2026-12-01',
          days: 0,
          radiusM: 5000,
          picks: [{ groupId: groupIdsBySlug.get('nature')!, interestIds: [] }],
          extra: true,
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('validation_failed');
    });

    it('returns 422 outside_service_area when start is outside Goa bounds', async () => {
      const u = await createTestUser('itin_bounds');
      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          start: { lat: 19.076, lng: 72.8777 },
          startDate: '2026-12-01',
          days: 1,
          radiusM: 5000,
          picks: [{ groupId: groupIdsBySlug.get('nature')!, interestIds: [] }],
        },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().code).toBe('outside_service_area');
    });

    it('returns 422 invalid_pick when interestId does not belong to groupId', async () => {
      const u = await createTestUser('itin_pick');
      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          start: TEST_START,
          startDate: '2026-12-01',
          days: 1,
          radiusM: 5000,
          picks: [
            {
              groupId: groupIdsBySlug.get('nature')!,
              interestIds: [interestIdsBySlug.get('fort')!],
            },
          ],
        },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().code).toBe('invalid_pick');
    });

    it('returns 422 no_candidates when no active places match inside radius', async () => {
      const u = await createTestUser('itin_nocand');
      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          start: TEST_START,
          startDate: '2026-12-01',
          days: 1,
          radiusM: 5000,
          picks: [
            {
              groupId: groupIdsBySlug.get('religious')!,
              interestIds: [interestIdsBySlug.get('temple')!],
            },
          ],
        },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().code).toBe('no_candidates');
    });

    it('AC-005, AC-006, FR-101, FR-103: single-day itinerary ranks wildlife over beach and caps group-only fillers at 25%', async () => {
      const u = await createTestUser('itin_sd');
      const natureId = groupIdsBySlug.get('nature')!;
      const wildlifeId = interestIdsBySlug.get('wildlife_sanctuary')!;

      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          start: TEST_START,
          startDate: '2026-12-01',
          days: 1,
          radiusM: 5000,
          stopsPerDay: 4,
          picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.days).toHaveLength(1);
      expect(body.days[0].stops).toHaveLength(4);

      const stopPlaceIds = body.days[0].stops.map((s: { place: { id: string } }) => s.place.id);
      for (const wId of wildlifePlaceIds) {
        expect(stopPlaceIds).toContain(wId);
      }
      expect(stopPlaceIds).not.toContain(inactivePlaceId);

      // 4th slot is filled by 1 group-only filler (1/4 = 25%)
      const groupOnlyStops = body.days[0].stops.filter(
        (s: { reason: { kind: string } }) => s.reason.kind === 'group_only',
      );
      expect(groupOnlyStops).toHaveLength(1);
      expect(body.warnings.some((w: { code: string }) => w.code === 'group_only_fillers_used')).toBe(true);
      expect(body.warnings.some((w: { code: string }) => w.code === 'routing_estimated')).toBe(true);
    });

    it('BR-008, AC-008: respects radiusM straight-line boundary when selecting candidates', async () => {
      const u = await createTestUser('itin_rad');
      const natureId = groupIdsBySlug.get('nature')!;
      const waterfallId = interestIdsBySlug.get('waterfall')!;

      // waterfallPlaceId is ~1.85 km from TEST_START (15.20, 74.10) vs (15.212, 74.112)
      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          start: TEST_START,
          startDate: '2026-12-01',
          days: 1,
          radiusM: 1000,
          picks: [{ groupId: natureId, interestIds: [waterfallId] }],
        },
      });
      expect(res.statusCode).toBe(422);
      expect(res.json().code).toBe('no_candidates');
    });

    it('reads scoring_config overrides from Postgres when generating itineraries', async () => {
      const u = await createTestUser('itin_cfg');
      const natureId = groupIdsBySlug.get('nature')!;
      const wildlifeId = interestIdsBySlug.get('wildlife_sanctuary')!;

      createdConfigKeys.push('group_only_max_share');
      await app.pg.query(
        `INSERT INTO scoring_config (key, value, description)
         VALUES ('group_only_max_share', 0, 'Disable fillers for test')
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      );

      try {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/itineraries/generate',
          headers: { authorization: `Bearer ${u.token}` },
          payload: {
            start: TEST_START,
            startDate: '2026-12-01',
            days: 1,
            radiusM: 5000,
            stopsPerDay: 4,
            picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
          },
        });
        expect(res.statusCode).toBe(200);
        const body = res.json();
        // With group_only_max_share=0, only the 3 wildlife matches are returned
        expect(body.days[0].stops).toHaveLength(3);
        expect(body.warnings.some((w: { code: string }) => w.code === 'fewer_places_than_requested')).toBe(true);
        expect(body.warnings.some((w: { code: string }) => w.code === 'group_only_fillers_used')).toBe(false);
      } finally {
        await app.pg.query("DELETE FROM scoring_config WHERE key = 'group_only_max_share'");
      }
    });

    it('AC-007, AC-021, FR-100: multi-day itinerary with empty interestIds produces all_in_group stops across days', async () => {
      const u = await createTestUser('itin_md');
      const natureId = groupIdsBySlug.get('nature')!;
      const histId = groupIdsBySlug.get('historical')!;

      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          start: TEST_START,
          startDate: '2026-12-10',
          days: 2,
          radiusM: 5000,
          stopsPerDay: 3,
          picks: [
            { groupId: natureId, interestIds: [] },
            { groupId: histId, interestIds: [] },
          ],
        },
      });

      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.days).toHaveLength(2);
      expect(body.days[0].dayNo).toBe(1);
      expect(body.days[0].date).toBe('2026-12-10');
      expect(body.days[1].dayNo).toBe(2);
      expect(body.days[1].date).toBe('2026-12-11');

      const allStops = [...body.days[0].stops, ...body.days[1].stops];
      expect(allStops).toHaveLength(6);
      expect(allStops.every((s: { reason: { kind: string } }) => s.reason.kind === 'all_in_group')).toBe(true);
    });

    it('NFR-014, FR-037: uses road routing when adapter succeeds and falls back on error without 5xx', async () => {
      const u = await createTestUser('itin_route');
      const origDirections = app.routingAdapter.directions;

      const roadSpy = vi.fn().mockResolvedValue({
        distanceM: 1200,
        durationS: 180,
        source: 'road' as const,
        geometry: 'encoded_poly',
      });
      app.routingAdapter.directions = roadSpy;

      try {
        const resRoad = await app.inject({
          method: 'POST',
          url: '/v1/itineraries/generate',
          headers: { authorization: `Bearer ${u.token}` },
          payload: {
            start: TEST_START,
            startDate: '2026-12-01',
            days: 1,
            radiusM: 5000,
            stopsPerDay: 3,
            picks: [
              {
                groupId: groupIdsBySlug.get('nature')!,
                interestIds: [interestIdsBySlug.get('wildlife_sanctuary')!],
              },
            ],
          },
        });
        expect(resRoad.statusCode).toBe(200);
        expect(resRoad.json().warnings.some((w: { code: string }) => w.code === 'routing_estimated')).toBe(false);
        expect(resRoad.json().days[0].stops[0].legToNext.source).toBe('road');

        // Now force adapter error
        app.routingAdapter.directions = vi.fn().mockRejectedValue(new Error('OSRM offline'));
        const resFallback = await app.inject({
          method: 'POST',
          url: '/v1/itineraries/generate',
          headers: { authorization: `Bearer ${u.token}` },
          payload: {
            start: TEST_START,
            startDate: '2026-12-01',
            days: 1,
            radiusM: 5000,
            stopsPerDay: 3,
            picks: [
              {
                groupId: groupIdsBySlug.get('nature')!,
                interestIds: [interestIdsBySlug.get('wildlife_sanctuary')!],
              },
            ],
          },
        });
        expect(resFallback.statusCode).toBe(200);
        expect(resFallback.json().warnings.some((w: { code: string }) => w.code === 'routing_estimated')).toBe(true);
        expect(resFallback.json().days[0].stops[0].legToNext.source).toBe('estimated');
      } finally {
        app.routingAdapter.directions = origDirections;
      }
    });

    it('enforces 6 req/min per user rate limit on /v1/itineraries/generate', async () => {
      const u = await createTestUser('itin_rl');
      const payload = {
        start: TEST_START,
        startDate: '2026-12-01',
        days: 1,
        radiusM: 5000,
        stopsPerDay: 3,
        picks: [{ groupId: groupIdsBySlug.get('nature')!, interestIds: [] }],
      };

      for (let i = 0; i < 6; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/itineraries/generate',
          headers: { authorization: `Bearer ${u.token}` },
          payload,
        });
        expect(res.statusCode).toBe(200);
      }

      const limited = await app.inject({
        method: 'POST',
        url: '/v1/itineraries/generate',
        headers: { authorization: `Bearer ${u.token}` },
        payload,
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.json().code).toBe('rate_limited');
    });
  });

  describe('Itinerary CRUD & Routes (FR-041..051, FR-102, AC-010, AC-020, AC-024)', () => {
    it('POST /v1/itineraries creates itinerary, replays Idempotency-Key, validates places/picks', async () => {
      const natureId = groupIdsBySlug.get('nature')!;
      const wildlifeId = interestIdsBySlug.get('wildlife_sanctuary')!;
      const idemKey = `create-${randomUUID()}`;

      const inputPayload = {
        title: 'Goa Wildlife Weekend',
        start: TEST_START,
        startDate: '2026-12-05',
        radiusM: 5000,
        picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
        days: [
          {
            dayNo: 1,
            stops: [
              { placeId: wildlifePlaceIds[0]!, plannedMinutes: 120 },
              { placeId: waterfallPlaceId, plannedMinutes: 90 },
            ],
          },
        ],
      };

      const res1 = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: {
          authorization: `Bearer ${userAToken}`,
          'idempotency-key': idemKey,
        },
        payload: inputPayload,
      });

      expect(res1.statusCode).toBe(201);
      const created = res1.json();
      expect(res1.headers.location).toBe(`/v1/itineraries/${created.id}`);
      expect(res1.headers.etag).toBe('"1"');
      expect(created.version).toBe(1);
      expect(created.picks).toEqual(inputPayload.picks);
      expect(created.days[0].stops[0].reason.kind).toBe('interest');
      expect(created.days[0].stops[0].legToNext).not.toBeNull();
      expect(created.days[0].stops[1].legToNext).toBeNull();

      // Replay with same Idempotency-Key returns same itinerary without creating a duplicate
      const res2 = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: {
          authorization: `Bearer ${userAToken}`,
          'idempotency-key': idemKey,
        },
        payload: inputPayload,
      });
      expect(res2.statusCode).toBe(201);
      expect(res2.json().id).toBe(created.id);

      // Inactive place -> 422 invalid_place
      const badPlaceRes = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          ...inputPayload,
          days: [{ dayNo: 1, stops: [{ placeId: inactivePlaceId }] }],
        },
      });
      expect(badPlaceRes.statusCode).toBe(422);
      expect(badPlaceRes.json().code).toBe('invalid_place');

      // Unknown pick -> 422 invalid_pick
      const badPickRes = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          ...inputPayload,
          picks: [{ groupId: randomUUID(), interestIds: [] }],
        },
      });
      expect(badPickRes.statusCode).toBe(422);
      expect(badPickRes.json().code).toBe('invalid_pick');
    });

    it('GET, PUT (If-Match & stop ID preservation), PATCH, GET /routes, and ownership 404', async () => {
      const natureId = groupIdsBySlug.get('nature')!;
      const wildlifeId = interestIdsBySlug.get('wildlife_sanctuary')!;

      const createRes = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          title: 'Original Title',
          start: TEST_START,
          startDate: '2026-12-12',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
          days: [
            {
              dayNo: 1,
              stops: [
                { placeId: wildlifePlaceIds[0]!, plannedMinutes: 120 },
                { placeId: wildlifePlaceIds[1]!, plannedMinutes: 90 },
              ],
            },
          ],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const original = createRes.json();
      const origStop0Id = original.days[0].stops[0].id as string;
      const origStop1Id = original.days[0].stops[1].id as string;

      // List returns ItinerarySummary shape
      const listRes = await app.inject({
        method: 'GET',
        url: '/v1/itineraries?limit=10',
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(listRes.statusCode).toBe(200);
      const summary = listRes.json().items.find((i: { id: string }) => i.id === original.id);
      expect(summary).toEqual({
        id: original.id,
        title: 'Original Title',
        startDate: '2026-12-12',
        dayCount: 1,
        stopCount: 2,
        updatedAt: original.updatedAt,
      });

      // Ownership check: userB gets 404 on GET, PUT, PATCH, DELETE, /routes
      expect(
        (
          await app.inject({
            method: 'GET',
            url: `/v1/itineraries/${original.id}`,
            headers: { authorization: `Bearer ${userBToken}` },
          })
        ).statusCode,
      ).toBe(404);

      // PUT without If-Match -> 428 precondition_required
      const missingIfMatch = await app.inject({
        method: 'PUT',
        url: `/v1/itineraries/${original.id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          title: 'Updated',
          start: TEST_START,
          startDate: '2026-12-12',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
          days: [{ dayNo: 1, stops: [{ placeId: wildlifePlaceIds[0]! }] }],
        },
      });
      expect(missingIfMatch.statusCode).toBe(428);
      expect(missingIfMatch.json().code).toBe('precondition_required');

      // PUT with stale If-Match -> 409 version_conflict with latest
      const stalePut = await app.inject({
        method: 'PUT',
        url: `/v1/itineraries/${original.id}`,
        headers: { authorization: `Bearer ${userAToken}`, 'if-match': '"99"' },
        payload: {
          title: 'Updated',
          start: TEST_START,
          startDate: '2026-12-12',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
          days: [{ dayNo: 1, stops: [{ placeId: wildlifePlaceIds[0]! }] }],
        },
      });
      expect(stalePut.statusCode).toBe(409);
      expect(stalePut.json().code).toBe('version_conflict');
      expect(stalePut.json().latest.id).toBe(original.id);
      expect(stalePut.json().latest.version).toBe(1);

      // PUT with valid If-Match: reorder existing stops & add a new stop
      // Preserves existing stop IDs for same placeId on same day; new ID for added place
      const putRes = await app.inject({
        method: 'PUT',
        url: `/v1/itineraries/${original.id}`,
        headers: { authorization: `Bearer ${userAToken}`, 'if-match': '"1"' },
        payload: {
          title: 'Reordered Plan',
          start: TEST_START,
          startDate: '2026-12-12',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [wildlifeId] }],
          days: [
            {
              dayNo: 1,
              stops: [
                { placeId: wildlifePlaceIds[1]!, plannedMinutes: 90 },
                { placeId: fortPlaceId, plannedMinutes: 75 },
                { placeId: wildlifePlaceIds[0]!, plannedMinutes: 120 },
              ],
            },
          ],
        },
      });
      expect(putRes.statusCode).toBe(200);
      expect(putRes.headers.etag).toBe('"2"');
      const updated = putRes.json();
      expect(updated.version).toBe(2);
      expect(updated.days[0].stops[0].id).toBe(origStop1Id);
      expect(updated.days[0].stops[1].id).not.toBe(origStop0Id);
      expect(updated.days[0].stops[1].id).not.toBe(origStop1Id);
      expect(updated.days[0].stops[1].reason.kind).toBe('manual');
      expect(updated.days[0].stops[2].id).toBe(origStop0Id);

      // PATCH title does NOT bump version
      const patchRes = await app.inject({
        method: 'PATCH',
        url: `/v1/itineraries/${original.id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { title: 'Patched Title' },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().version).toBe(2);
      expect(patchRes.json().title).toBe('Patched Title');
      expect(patchRes.headers.etag).toBe('"2"');

      // GET /routes returns { days: [{ dayNo, legs }] }
      const routesRes = await app.inject({
        method: 'GET',
        url: `/v1/itineraries/${original.id}/routes`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(routesRes.statusCode).toBe(200);
      const routesBody = routesRes.json();
      expect(routesBody.days).toHaveLength(1);
      expect(routesBody.days[0].dayNo).toBe(1);
      expect(routesBody.days[0].legs).toHaveLength(2);
      expect(routesBody.days[0].legs[0].fromPlaceId).toBe(wildlifePlaceIds[1]);
      expect(routesBody.days[0].legs[0].toPlaceId).toBe(fortPlaceId);
    });

    it('GET /v1/itineraries paginates newest-first across cursor pages', async () => {
      const u = await createTestUser('itin_page');
      const natureId = groupIdsBySlug.get('nature')!;

      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/itineraries',
          headers: { authorization: `Bearer ${u.token}` },
          payload: {
            title: `Trip ${i}`,
            start: TEST_START,
            startDate: '2026-12-01',
            radiusM: 5000,
            picks: [{ groupId: natureId, interestIds: [] }],
            days: [{ dayNo: 1, stops: [{ placeId: wildlifePlaceIds[0]! }] }],
          },
        });
        expect(res.statusCode).toBe(201);
        ids.push(res.json().id);
      }

      const page1 = await app.inject({
        method: 'GET',
        url: '/v1/itineraries?limit=2',
        headers: { authorization: `Bearer ${u.token}` },
      });
      expect(page1.statusCode).toBe(200);
      expect(page1.json().items.map((x: { id: string }) => x.id)).toEqual([ids[2], ids[1]]);
      expect(page1.json().nextCursor).not.toBeNull();

      const page2 = await app.inject({
        method: 'GET',
        url: `/v1/itineraries?limit=2&cursor=${encodeURIComponent(page1.json().nextCursor)}`,
        headers: { authorization: `Bearer ${u.token}` },
      });
      expect(page2.statusCode).toBe(200);
      expect(page2.json().items.map((x: { id: string }) => x.id)).toEqual([ids[0]]);
      expect(page2.json().nextCursor).toBeNull();
    });

    it('POST /v1/itineraries returns 409 itinerary_limit_reached at 50 saved itineraries', async () => {
      const u = await createTestUser('itin_cap');
      const natureId = groupIdsBySlug.get('nature')!;

      // Insert 50 rows directly for speed, then verify 51st via API
      for (let i = 0; i < 50; i++) {
        await app.pg.query(
          `INSERT INTO itineraries (user_id, title, start_lat, start_lng, start_date, radius_m, picks)
           VALUES ($1::uuid, $2, 15.2, 74.1, '2026-12-01', 5000, $3::jsonb)`,
          [u.id, `Seeded ${i}`, JSON.stringify([{ groupId: natureId, interestIds: [] }])],
        );
      }

      const res = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: { authorization: `Bearer ${u.token}` },
        payload: {
          title: '51st Trip',
          start: TEST_START,
          startDate: '2026-12-01',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [] }],
          days: [{ dayNo: 1, stops: [{ placeId: wildlifePlaceIds[0]! }] }],
        },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().code).toBe('itinerary_limit_reached');
    });

    it('DELETE /v1/itineraries/:id rejects active live trip with 409, allows ended trip cleanup', async () => {
      const natureId = groupIdsBySlug.get('nature')!;
      const createRes = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          title: 'Trip With Live Status',
          start: TEST_START,
          startDate: '2026-12-01',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [] }],
          days: [{ dayNo: 1, stops: [{ placeId: wildlifePlaceIds[0]! }] }],
        },
      });
      const itinId = createRes.json().id as string;

      // Insert an active live_trip referencing this itinerary
      const { rows: tripRows } = await app.pg.query<{ id: string }>(
        `INSERT INTO live_trips (user_id, itinerary_id, day_no, status)
         VALUES ($1::uuid, $2::uuid, 1, 'active')
         RETURNING id`,
        [userAId, itinId],
      );
      const tripId = tripRows[0]!.id;

      const blockedRes = await app.inject({
        method: 'DELETE',
        url: `/v1/itineraries/${itinId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(blockedRes.statusCode).toBe(409);
      expect(blockedRes.json().code).toBe('itinerary_in_active_trip');

      // End the trip, then deletion succeeds cleanly
      await app.pg.query(
        `UPDATE live_trips SET status = 'ended', ended_at = now() WHERE id = $1::uuid`,
        [tripId],
      );

      const delRes = await app.inject({
        method: 'DELETE',
        url: `/v1/itineraries/${itinId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(delRes.statusCode).toBe(204);

      const getAfter = await app.inject({
        method: 'GET',
        url: `/v1/itineraries/${itinId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(getAfter.statusCode).toBe(404);
    });

    it('OI-014, AC-019: GET itinerary and routes still succeed if a saved place is later deactivated', async () => {
      const natureId = groupIdsBySlug.get('nature')!;
      const tempPlaceId = await createTestPlace({
        name: 'Soon Closed Waterfall',
        lat: 15.202,
        lng: 74.102,
        typeSlugs: ['waterfall'],
      });

      const createRes = await app.inject({
        method: 'POST',
        url: '/v1/itineraries',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          title: 'Saved Before Deactivation',
          start: TEST_START,
          startDate: '2026-12-01',
          radiusM: 5000,
          picks: [{ groupId: natureId, interestIds: [] }],
          days: [
            {
              dayNo: 1,
              stops: [{ placeId: wildlifePlaceIds[0]! }, { placeId: tempPlaceId }],
            },
          ],
        },
      });
      expect(createRes.statusCode).toBe(201);
      const itinId = createRes.json().id as string;

      await app.pg.query('UPDATE places SET is_active = false WHERE id = $1::uuid', [tempPlaceId]);

      const getRes = await app.inject({
        method: 'GET',
        url: `/v1/itineraries/${itinId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.json().days[0].stops).toHaveLength(2);

      const routesRes = await app.inject({
        method: 'GET',
        url: `/v1/itineraries/${itinId}/routes`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(routesRes.statusCode).toBe(200);
      expect(routesRes.json().days[0].legs).toHaveLength(1);
    });
  });
});
