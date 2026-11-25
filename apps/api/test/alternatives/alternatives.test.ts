import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedTaxonomy } from '../../../../db/seed/seed.js';
import { createTestApp } from '../helpers/createTestApp.js';

interface QueuedWsClient {
  nextMessage: (timeoutMs?: number) => Promise<Record<string, unknown>>;
  sendJson: (data: unknown) => void;
  close: () => void;
}

async function openWsClient(url: string): Promise<QueuedWsClient> {
  const ws = new WebSocket(url);
  const messages: Record<string, unknown>[] = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];

  ws.addEventListener('message', (ev) => {
    const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
    const waiter = waiters.shift();
    if (waiter) waiter(parsed);
    else messages.push(parsed);
  });

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket error')), { once: true });
  });

  return {
    sendJson(data: unknown) {
      ws.send(JSON.stringify(data));
    },
    nextMessage(timeoutMs = 3000) {
      if (messages.length > 0) return Promise.resolve(messages.shift()!);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`WS message timeout after ${timeoutMs}ms`)),
          timeoutMs,
        );
        waiters.push((msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
      });
    },
    close() {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    },
  };
}

describe('Alternatives API & WebSocket (FR-074..083, FR-098, BR-014, BR-017, AC-014..015)', () => {
  let app: FastifyInstance;
  let wsBaseUrl: string;

  const createdUserIds: string[] = [];
  const createdPlaceIds: string[] = [];

  let userAId: string;
  let userAToken: string;
  let userBToken: string;

  let natureGroupId: string;
  let wildlifeInterestId: string;

  let stopPlace1Id: string; // initial stop 1
  let stopPlace2Id: string; // initial stop 2
  let wildlifeAltId: string; // matches wildlife interest (~600m)
  let beachGroupAltId: string; // matches nature group only (~250m)
  let farAltId: string; // > 20km away
  let inactiveAltId: string; // inactive place

  let itineraryId: string;

  beforeAll(async () => {
    app = await createTestApp();
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    wsBaseUrl = addr.replace(/^http/, 'ws');

    const taxMaps = await seedTaxonomy(app.pg);
    natureGroupId = taxMaps.groupIdsBySlug.get('nature')!;
    wildlifeInterestId = taxMaps.interestIdsBySlug.get('wildlife_sanctuary')!;
    const beachCatId = taxMaps.categoryIdsBySlug.get('beach')!;
    const wildlifeCatId = taxMaps.categoryIdsBySlug.get('wildlife_sanctuary')!;

    const suffixA = randomUUID().replace(/-/g, '').slice(0, 10);
    const suffixB = randomUUID().replace(/-/g, '').slice(0, 10);
    const { rows: uARows } = await app.pg.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, 'Alt User A') RETURNING id`,
      [`alt_a_${suffixA}@example.com`, `alt_a_${suffixA}`],
    );
    userAId = uARows[0]!.id;
    createdUserIds.push(userAId);
    userAToken = app.jwt.sign({ sub: userAId });

    const { rows: uBRows } = await app.pg.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, 'Alt User B') RETURNING id`,
      [`alt_b_${suffixB}@example.com`, `alt_b_${suffixB}`],
    );
    createdUserIds.push(uBRows[0]!.id);
    userBToken = app.jwt.sign({ sub: uBRows[0]!.id });

    async function insertPlace(opts: {
      name: string;
      lat: number;
      lng: number;
      isActive?: boolean;
      catId?: string;
      interestId?: string;
    }): Promise<string> {
      const { rows } = await app.pg.query<{ id: string }>(
        `INSERT INTO places (
           name, locality, geom, is_active,
           external_rating_avg, external_rating_count, external_rating_source, external_rating_as_of
         )
         VALUES (
           $1, 'Panaji', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4,
           4.5, 150, 'google', '2026-01-15'
         )
         RETURNING id`,
        [opts.name, opts.lng, opts.lat, opts.isActive ?? true],
      );
      const id = rows[0]!.id;
      createdPlaceIds.push(id);
      if (opts.catId) {
        await app.pg.query(
          `INSERT INTO place_categories (place_id, category_id) VALUES ($1, $2)`,
          [id, opts.catId],
        );
      }
      if (opts.interestId) {
        await app.pg.query(
          `INSERT INTO place_interests (place_id, interest_id) VALUES ($1, $2)`,
          [id, opts.interestId],
        );
      }
      return id;
    }

    // Reference origin for search: (15.4900, 73.8200)
    stopPlace1Id = await insertPlace({
      name: 'Alt Stop 1',
      lat: 15.4905,
      lng: 73.8205,
      catId: beachCatId,
    });
    stopPlace2Id = await insertPlace({
      name: 'Alt Stop 2',
      lat: 15.491,
      lng: 73.821,
      catId: beachCatId,
    });
    beachGroupAltId = await insertPlace({
      name: 'Alt Beach Group Only',
      lat: 15.492,
      lng: 73.82,
      catId: beachCatId,
    });
    wildlifeAltId = await insertPlace({
      name: 'Alt Wildlife Match',
      lat: 15.495,
      lng: 73.82,
      catId: wildlifeCatId,
      interestId: wildlifeInterestId,
    });
    farAltId = await insertPlace({
      name: 'Alt Far Away',
      lat: 15.05,
      lng: 74.05,
      catId: wildlifeCatId,
      interestId: wildlifeInterestId,
    });
    inactiveAltId = await insertPlace({
      name: 'Alt Inactive',
      lat: 15.4902,
      lng: 73.8202,
      isActive: false,
      catId: wildlifeCatId,
      interestId: wildlifeInterestId,
    });

    const picks = [{ groupId: natureGroupId, interestIds: [wildlifeInterestId] }];
    const { rows: itinRows } = await app.pg.query<{ id: string }>(
      `INSERT INTO itineraries (
         user_id, title, start_lat, start_lng, start_label, start_date, radius_m, picks
       )
       VALUES ($1, 'Alt Test Itinerary', 15.49, 73.82, 'Panaji', '2026-12-02', 20000, $2::jsonb)
       RETURNING id`,
      [userAId, JSON.stringify(picks)],
    );
    itineraryId = itinRows[0]!.id;

    const { rows: dayRows } = await app.pg.query<{ id: string }>(
      `INSERT INTO itinerary_days (itinerary_id, day_no, date)
       VALUES ($1, 1, '2026-12-02') RETURNING id`,
      [itineraryId],
    );
    await app.pg.query(
      `INSERT INTO itinerary_stops (day_id, place_id, position, planned_minutes)
       VALUES ($1, $2, 1, 60), ($1, $3, 2, 60)`,
      [dayRows[0]!.id, stopPlace1Id, stopPlace2Id],
    );
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await app.pg.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [createdUserIds]);
    }
    if (createdPlaceIds.length > 0) {
      await app.pg.query(`DELETE FROM places WHERE id = ANY($1::uuid[])`, [createdPlaceIds]);
    }
    await app.close();
  });

  it('FR-074..078, FR-083, FR-098, BR-014, AC-014: search ranks interests above group-only, excludes visited/current/upcoming, and leaves skipped eligible', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId, dayNo: 1 },
    });
    expect(startRes.statusCode).toBe(201);
    const trip = startRes.json();
    const tripId = trip.id as string;

    try {
      // 401 unauthorized
      const unauth = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        payload: { origin: { lat: 15.49, lng: 73.82 } },
      });
      expect(unauth.statusCode).toBe(401);

      // 404 ownership check
      const otherUser = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userBToken}` },
        payload: { origin: { lat: 15.49, lng: 73.82 } },
      });
      expect(otherUser.statusCode).toBe(404);

      // 400 validation_failed
      const badSearch = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { origin: { lat: 120, lng: 73.82 } },
      });
      expect(badSearch.statusCode).toBe(400);
      expect(badSearch.json().code).toBe('validation_failed');

      // Search with manual origin (FR-098) within 2500m: excludes stopPlace1Id (current), stopPlace2Id (upcoming), farAltId, inactiveAltId
      const searchRes = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          origin: { lat: 15.49, lng: 73.82 },
          maxStraightLineM: 2500,
          limit: 10,
        },
      });
      expect(searchRes.statusCode).toBe(200);
      const items = searchRes.json().items as Array<{
        place: { id: string };
        score: number;
        straightLineM: number;
        reason: { kind: string; matchedInterestIds: string[] };
      }>;
      const returnedIds = items.map((i) => i.place.id);
      expect(returnedIds).toContain(wildlifeAltId);
      expect(returnedIds).toContain(beachGroupAltId);
      expect(returnedIds).not.toContain(stopPlace1Id);
      expect(returnedIds).not.toContain(stopPlace2Id);
      expect(returnedIds).not.toContain(farAltId);
      expect(returnedIds).not.toContain(inactiveAltId);

      // Wildlife match ranks above closer beach group-only candidate (FR-077)
      expect(returnedIds.indexOf(wildlifeAltId)).toBeLessThan(
        returnedIds.indexOf(beachGroupAltId),
      );

      // Skip stop 1 -> stop 1 becomes eligible in alternatives while stop 2 (current) remains excluded
      const skip1 = await app.inject({
        method: 'PATCH',
        url: `/v1/live-trips/${tripId}/stops/${trip.stops[0].id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { status: 'skipped', expectedVersion: 1 },
      });
      expect(skip1.statusCode).toBe(200);

      const afterSkipSearch = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          origin: { lat: 15.49, lng: 73.82 },
          maxStraightLineM: 2500,
        },
      });
      const idsAfterSkip = (
        afterSkipSearch.json().items as Array<{ place: { id: string } }>
      ).map((i) => i.place.id);
      expect(idsAfterSkip).toContain(stopPlace1Id);
      expect(idsAfterSkip).not.toContain(stopPlace2Id);

      // Mark stop 2 visited -> excluded
      const visit2 = await app.inject({
        method: 'PATCH',
        url: `/v1/live-trips/${tripId}/stops/${trip.stops[1].id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { status: 'visited', expectedVersion: 2 },
      });
      expect(visit2.statusCode).toBe(200);

      const afterVisitSearch = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          origin: { lat: 15.49, lng: 73.82 },
          maxStraightLineM: 2500,
        },
      });
      const idsAfterVisit = (
        afterVisitSearch.json().items as Array<{ place: { id: string } }>
      ).map((i) => i.place.id);
      expect(idsAfterVisit).not.toContain(stopPlace2Id);
    } finally {
      await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      await app.inject({
        method: 'DELETE',
        url: `/v1/live-trips/${tripId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
    }
  });

  it('FR-080..082, BR-017, AC-015: apply alternative (replace & add), rejects visited/skipped replace, leaves saved itinerary untouched', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId, dayNo: 1 },
    });
    expect(startRes.statusCode).toBe(201);
    const trip = startRes.json();
    const tripId = trip.id as string;

    try {
      const stop1Id = trip.stops[0].id as string;
      const stop2Id = trip.stops[1].id as string;

      // 422 invalid_place for inactive or unknown place
      const badPlace = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/apply`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          placeId: inactiveAltId,
          mode: 'add',
          expectedVersion: 1,
        },
      });
      expect(badPlace.statusCode).toBe(422);
      expect(badPlace.json().code).toBe('invalid_place');

      // 409 version_conflict includes latest
      const staleApply = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/apply`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          placeId: wildlifeAltId,
          mode: 'add',
          expectedVersion: 99,
        },
      });
      expect(staleApply.statusCode).toBe(409);
      expect(staleApply.json().code).toBe('version_conflict');
      expect(staleApply.json().latest.version).toBe(1);

      // Replace upcoming stop 2 with wildlifeAltId
      const replaceRes = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/apply`,
        headers: {
          authorization: `Bearer ${userAToken}`,
          'idempotency-key': `apply-${randomUUID()}`,
        },
        payload: {
          placeId: wildlifeAltId,
          mode: 'replace',
          replaceStopId: stop2Id,
          expectedVersion: 1,
        },
      });
      expect(replaceRes.statusCode).toBe(200);
      expect(replaceRes.json().version).toBe(2);
      expect(replaceRes.json().stops[1].placeId).toBe(wildlifeAltId);
      expect(replaceRes.json().stops[1].status).toBe('upcoming');

      // Add beachGroupAltId at position 2
      const addRes = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/apply`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          placeId: beachGroupAltId,
          mode: 'add',
          position: 2,
          expectedVersion: 2,
        },
      });
      expect(addRes.statusCode).toBe(200);
      const afterAdd = addRes.json();
      expect(afterAdd.version).toBe(3);
      expect(afterAdd.stops).toHaveLength(3);
      expect(afterAdd.stops[1].placeId).toBe(beachGroupAltId);
      expect(afterAdd.stops[1].position).toBe(2);
      expect(afterAdd.stops[2].placeId).toBe(wildlifeAltId);
      expect(afterAdd.stops[2].position).toBe(3);

      // Mark stop 1 visited and stop 2 (afterAdd.stops[1].id) skipped -> both reject mode='replace' with 409 invalid_transition
      await app.inject({
        method: 'PATCH',
        url: `/v1/live-trips/${tripId}/stops/${stop1Id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { status: 'visited', expectedVersion: 3 },
      });
      await app.inject({
        method: 'PATCH',
        url: `/v1/live-trips/${tripId}/stops/${afterAdd.stops[1].id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { status: 'skipped', expectedVersion: 4 },
      });

      const replaceVisited = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/apply`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          placeId: stopPlace2Id,
          mode: 'replace',
          replaceStopId: stop1Id,
          expectedVersion: 5,
        },
      });
      expect(replaceVisited.statusCode).toBe(409);
      expect(replaceVisited.json().code).toBe('invalid_transition');

      const replaceSkipped = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/apply`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          placeId: stopPlace2Id,
          mode: 'replace',
          replaceStopId: afterAdd.stops[1].id,
          expectedVersion: 5,
        },
      });
      expect(replaceSkipped.statusCode).toBe(409);
      expect(replaceSkipped.json().code).toBe('invalid_transition');

      // Saved itinerary_stops remain untouched (still only stopPlace1Id, stopPlace2Id)
      const { rows: savedStops } = await app.pg.query<{ place_id: string }>(
        `SELECT s.place_id
         FROM itinerary_stops s
         JOIN itinerary_days d ON d.id = s.day_id
         WHERE d.itinerary_id = $1
         ORDER BY s.position ASC`,
        [itineraryId],
      );
      expect(savedStops.map((r) => r.place_id)).toEqual([stopPlace1Id, stopPlace2Id]);

      // Ended trip rejects search and apply with 409 trip_not_active
      await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      const endedSearch = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { origin: { lat: 15.49, lng: 73.82 } },
      });
      expect(endedSearch.statusCode).toBe(409);
      expect(endedSearch.json().code).toBe('trip_not_active');
    } finally {
      await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      await app.inject({
        method: 'DELETE',
        url: `/v1/live-trips/${tripId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
    }
  });

  it('FR-074, FR-075: WebSocket alternatives.request returns no_position before fix and ranked items after position frame', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId, dayNo: 1 },
    });
    expect(startRes.statusCode).toBe(201);
    const tripId = startRes.json().id as string;

    try {
      const ticketRes = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/ws-ticket`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      const ws = await openWsClient(`${wsBaseUrl}/v1/live-trips/${tripId}/ws`);
      ws.sendJson({ type: 'auth', payload: { ticket: ticketRes.json().ticket } });
      expect((await ws.nextMessage()).type).toBe('trip.state');

      // Before any position frame -> no_position
      ws.sendJson({
        type: 'alternatives.request',
        requestId: 'req-no-pos',
        payload: { limit: 5 },
      });
      const noPosResp = await ws.nextMessage();
      expect(noPosResp).toEqual({
        type: 'alternatives.response',
        requestId: 'req-no-pos',
        payload: { ok: false, code: 'no_position' },
      });

      // Stream position, then request alternatives
      ws.sendJson({
        type: 'position',
        payload: {
          lat: 15.49,
          lng: 73.82,
          accuracyM: 15,
          ts: new Date().toISOString(),
        },
      });
      ws.sendJson({
        type: 'alternatives.request',
        requestId: 'req-with-pos',
        payload: { limit: 5, maxStraightLineM: 2500 },
      });
      const okResp = await ws.nextMessage();
      expect(okResp.type).toBe('alternatives.response');
      expect(okResp.requestId).toBe('req-with-pos');
      const payload = okResp.payload as {
        ok: boolean;
        items: Array<{ place: { id: string } }>;
      };
      expect(payload.ok).toBe(true);
      expect(payload.items[0]?.place.id).toBe(wildlifeAltId);

      ws.close();
    } finally {
      await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      await app.inject({
        method: 'DELETE',
        url: `/v1/live-trips/${tripId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
    }
  });
});
