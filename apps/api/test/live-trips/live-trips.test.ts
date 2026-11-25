import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import Fastify from 'fastify';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { authPlugin } from '../../src/plugins/auth.js';
import { dbPlugin } from '../../src/plugins/db.js';
import { errorHandler } from '../../src/plugins/error-handler.js';
import { redisPlugin } from '../../src/plugins/redis.js';
import { routingPlugin } from '../../src/plugins/routing.js';
import { TripEventsHub } from '../../src/modules/live-trips/events.js';
import { liveTripsRoutes } from '../../src/modules/live-trips/routes.js';
import { createTestApp } from '../helpers/createTestApp.js';

interface QueuedWsClient {
  ws: WebSocket;
  nextMessage: (timeoutMs?: number) => Promise<Record<string, unknown>>;
  waitForClose: (timeoutMs?: number) => Promise<{ code: number; reason: string }>;
  sendJson: (data: unknown) => void;
  close: () => void;
}

async function openWsClient(url: string): Promise<QueuedWsClient> {
  const ws = new WebSocket(url);
  const messages: Record<string, unknown>[] = [];
  const waiters: Array<(msg: Record<string, unknown>) => void> = [];
  let closedInfo: { code: number; reason: string } | null = null;
  const closeWaiters: Array<(info: { code: number; reason: string }) => void> = [];

  ws.addEventListener('message', (ev) => {
    const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
    const waiter = waiters.shift();
    if (waiter) {
      waiter(parsed);
    } else {
      messages.push(parsed);
    }
  });

  ws.addEventListener('close', (ev) => {
    closedInfo = { code: ev.code, reason: ev.reason };
    while (closeWaiters.length > 0) {
      const resolve = closeWaiters.shift()!;
      resolve(closedInfo);
    }
  });

  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error('WebSocket connection error')), {
      once: true,
    });
  });

  return {
    ws,
    sendJson(data: unknown) {
      ws.send(JSON.stringify(data));
    },
    nextMessage(timeoutMs = 3000) {
      if (messages.length > 0) {
        return Promise.resolve(messages.shift()!);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = waiters.indexOf(onMsg);
          if (idx >= 0) waiters.splice(idx, 1);
          reject(new Error(`Timed out waiting for WebSocket message after ${timeoutMs}ms`));
        }, timeoutMs);
        const onMsg = (msg: Record<string, unknown>) => {
          clearTimeout(timer);
          resolve(msg);
        };
        waiters.push(onMsg);
      });
    },
    waitForClose(timeoutMs = 3000) {
      if (closedInfo) {
        return Promise.resolve(closedInfo);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          reject(new Error(`Timed out waiting for WebSocket close after ${timeoutMs}ms`));
        }, timeoutMs);
        closeWaiters.push((info) => {
          clearTimeout(timer);
          resolve(info);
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

describe('Live Trips API & WebSocket Protocol (FR-061..073, FR-096..097, NFR-014, NFR-032, AC-011..013, AC-022..023)', () => {
  let app: FastifyInstance;
  let baseUrl: string;
  let wsBaseUrl: string;

  const createdUserIds: string[] = [];
  const createdPlaceIds: string[] = [];
  const createdItineraryIds: string[] = [];

  let userAId: string;
  let userAToken: string;
  let userBId: string;
  let userBToken: string;

  let place1Id: string;
  let place2Id: string;
  let place3Id: string;
  let itineraryAId: string;
  let itineraryBId: string;

  async function createUser(prefix: string): Promise<{ id: string; token: string }> {
    const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
    const username = `${prefix}_${suffix}`;
    const { rows } = await app.pg.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [`${username}@example.com`, username, `User ${prefix}`],
    );
    const id = rows[0]!.id;
    createdUserIds.push(id);
    const token = app.jwt.sign({ sub: id });
    return { id, token };
  }

  async function createPlace(
    name: string,
    lat: number,
    lng: number,
    arrivalRadiusM: number | null = 75,
  ): Promise<string> {
    const { rows } = await app.pg.query<{ id: string }>(
      `INSERT INTO places (
         name, locality, geom, arrival_radius_m, is_active,
         external_rating_avg, external_rating_count, external_rating_source, external_rating_as_of
       )
       VALUES (
         $1, 'Panaji', ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, true,
         4.5, 100, 'google', '2026-01-15'
       )
       RETURNING id`,
      [name, lng, lat, arrivalRadiusM],
    );
    const id = rows[0]!.id;
    createdPlaceIds.push(id);
    return id;
  }

  async function createItinerary(
    userId: string,
    days: Array<{ dayNo: number; placeIds: string[] }>,
  ): Promise<string> {
    const { rows } = await app.pg.query<{ id: string }>(
      `INSERT INTO itineraries (
         user_id, title, start_lat, start_lng, start_label, start_date, radius_m, picks
       )
       VALUES ($1, 'Goa Test Trip', 15.4909, 73.8278, 'Panaji', '2026-12-01', 15000, '[]'::jsonb)
       RETURNING id`,
      [userId],
    );
    const itineraryId = rows[0]!.id;
    createdItineraryIds.push(itineraryId);

    for (const day of days) {
      const { rows: dayRows } = await app.pg.query<{ id: string }>(
        `INSERT INTO itinerary_days (itinerary_id, day_no, date)
         VALUES ($1, $2, '2026-12-01')
         RETURNING id`,
        [itineraryId, day.dayNo],
      );
      const dayId = dayRows[0]!.id;
      for (let i = 0; i < day.placeIds.length; i++) {
        await app.pg.query(
          `INSERT INTO itinerary_stops (day_id, place_id, position, planned_minutes)
           VALUES ($1, $2, $3, 60)`,
          [dayId, day.placeIds[i]!, i + 1],
        );
      }
    }

    return itineraryId;
  }

  beforeAll(async () => {
    app = await createTestApp();
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = address;
    wsBaseUrl = address.replace(/^http/, 'ws');

    const uA = await createUser('lt_a');
    userAId = uA.id;
    userAToken = uA.token;

    const uB = await createUser('lt_b');
    userBId = uB.id;
    userBToken = uB.token;

    place1Id = await createPlace('LT Place 1', 15.491, 73.821, 90);
    place2Id = await createPlace('LT Place 2', 15.495, 73.825, 75);
    place3Id = await createPlace('LT Place 3', 15.501, 73.831, 75);

    itineraryAId = await createItinerary(userAId, [
      { dayNo: 1, placeIds: [place1Id, place2Id, place3Id] },
    ]);
    itineraryBId = await createItinerary(userBId, [{ dayNo: 1, placeIds: [place1Id] }]);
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

  it('FR-061..072, AC-011, AC-013: full REST lifecycle, ownership, idempotency, version conflict, and trip history', async () => {
    // 401 unauthorized
    const unauth = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      payload: { itineraryId: itineraryAId },
    });
    expect(unauth.statusCode).toBe(401);

    // 400 validation_failed
    const badBody = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: 'not-a-uuid' },
    });
    expect(badBody.statusCode).toBe(400);
    expect(badBody.json().code).toBe('validation_failed');

    // 404 for another user's itinerary (ownership)
    const otherItin = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: itineraryBId },
    });
    expect(otherItin.statusCode).toBe(404);

    // 422 invalid_day
    const badDay = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: itineraryAId, dayNo: 5 },
    });
    expect(badDay.statusCode).toBe(422);
    expect(badDay.json().code).toBe('invalid_day');

    // GET /active -> 404 before starting
    const noActive = await app.inject({
      method: 'GET',
      url: '/v1/live-trips/active',
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(noActive.statusCode).toBe(404);

    // 201 start live trip with Idempotency-Key
    const idemKey = `start-${randomUUID()}`;
    const started = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: {
        authorization: `Bearer ${userAToken}`,
        'idempotency-key': idemKey,
      },
      payload: { itineraryId: itineraryAId, dayNo: 1 },
    });
    expect(started.statusCode).toBe(201);
    const trip = started.json();
    expect(trip.status).toBe('active');
    expect(trip.version).toBe(1);
    expect(trip.stops).toHaveLength(3);
    expect(trip.stops[0].status).toBe('current');
    expect(trip.stops[1].status).toBe('upcoming');
    expect(trip.currentStopId).toBe(trip.stops[0].id);

    // Idempotency replay returns same trip
    const replay = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: {
        authorization: `Bearer ${userAToken}`,
        'idempotency-key': idemKey,
      },
      payload: { itineraryId: itineraryAId, dayNo: 1 },
    });
    expect(replay.statusCode).toBe(201);
    expect(replay.json().id).toBe(trip.id);

    // 409 trip_already_active with activeTripId
    const secondTrip = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: itineraryAId, dayNo: 1 },
    });
    expect(secondTrip.statusCode).toBe(409);
    expect(secondTrip.json().code).toBe('trip_already_active');
    expect(secondTrip.json().activeTripId).toBe(trip.id);

    // GET /active & GET /:tripId
    const activeRes = await app.inject({
      method: 'GET',
      url: '/v1/live-trips/active',
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(activeRes.statusCode).toBe(200);
    expect(activeRes.json().id).toBe(trip.id);

    // Ownership: user B cannot read user A's trip
    const otherRead = await app.inject({
      method: 'GET',
      url: `/v1/live-trips/${trip.id}`,
      headers: { authorization: `Bearer ${userBToken}` },
    });
    expect(otherRead.statusCode).toBe(404);

    // PATCH stop 1 -> visited
    const stop1Id = trip.stops[0].id as string;
    const stop2Id = trip.stops[1].id as string;
    const mark1 = await app.inject({
      method: 'PATCH',
      url: `/v1/live-trips/${trip.id}/stops/${stop1Id}`,
      headers: {
        authorization: `Bearer ${userAToken}`,
        'idempotency-key': `mark-${randomUUID()}`,
      },
      payload: { status: 'visited', expectedVersion: 1 },
    });
    expect(mark1.statusCode).toBe(200);
    const afterMark1 = mark1.json();
    expect(afterMark1.version).toBe(2);
    expect(afterMark1.stops[0].status).toBe('visited');
    expect(afterMark1.stops[0].visitedBy).toBe('manual');
    expect(afterMark1.stops[0].visitedAt).toBeTruthy();
    expect(afterMark1.stops[1].status).toBe('current');
    expect(afterMark1.currentStopId).toBe(stop2Id);

    // 409 version_conflict includes latest
    const staleMark = await app.inject({
      method: 'PATCH',
      url: `/v1/live-trips/${trip.id}/stops/${stop2Id}`,
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { status: 'skipped', expectedVersion: 1 },
    });
    expect(staleMark.statusCode).toBe(409);
    expect(staleMark.json().code).toBe('version_conflict');
    expect(staleMark.json().latest.version).toBe(2);

    // 409 invalid_transition on visited stop
    const undoVisited = await app.inject({
      method: 'PATCH',
      url: `/v1/live-trips/${trip.id}/stops/${stop1Id}`,
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { status: 'upcoming', expectedVersion: 2 },
    });
    expect(undoVisited.statusCode).toBe(409);
    expect(undoVisited.json().code).toBe('invalid_transition');

    // PATCH stop 2 -> skipped
    const mark2 = await app.inject({
      method: 'PATCH',
      url: `/v1/live-trips/${trip.id}/stops/${stop2Id}`,
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { status: 'skipped', expectedVersion: 2 },
    });
    expect(mark2.statusCode).toBe(200);
    expect(mark2.json().version).toBe(3);

    // GET /routes -> 1 leg? Only stop 3 remains unresolved so 0 legs right now; skip->upcoming on stop2 restores 2 remaining
    const requeue2 = await app.inject({
      method: 'PATCH',
      url: `/v1/live-trips/${trip.id}/stops/${stop2Id}`,
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { status: 'upcoming', expectedVersion: 3 },
    });
    expect(requeue2.statusCode).toBe(200);
    expect(requeue2.json().currentStopId).toBe(stop2Id);

    const routesRes = await app.inject({
      method: 'GET',
      url: `/v1/live-trips/${trip.id}/routes`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(routesRes.statusCode).toBe(200);
    expect(routesRes.json().legs).toHaveLength(1);
    expect(routesRes.json().legs[0]).toMatchObject({
      fromPlaceId: place2Id,
      toPlaceId: place3Id,
      source: 'estimated',
      geometry: null,
    });

    // Cannot delete active trip (409 trip_still_active)
    const delActive = await app.inject({
      method: 'DELETE',
      url: `/v1/live-trips/${trip.id}`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(delActive.statusCode).toBe(409);
    expect(delActive.json().code).toBe('trip_still_active');

    // End trip (idempotent)
    const end1 = await app.inject({
      method: 'POST',
      url: `/v1/live-trips/${trip.id}/end`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(end1.statusCode).toBe(200);
    expect(end1.json().status).toBe('ended');
    expect(end1.json().endedAt).toBeTruthy();

    const end2 = await app.inject({
      method: 'POST',
      url: `/v1/live-trips/${trip.id}/end`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(end2.statusCode).toBe(200);
    expect(end2.json().version).toBe(end1.json().version);

    // 409 trip_not_active on ended trip mutations / ws-ticket
    const ticketOnEnded = await app.inject({
      method: 'POST',
      url: `/v1/live-trips/${trip.id}/ws-ticket`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(ticketOnEnded.statusCode).toBe(409);
    expect(ticketOnEnded.json().code).toBe('trip_not_active');

    // GET /v1/live-trips history matches LiveTripSummarySchema (no locations)
    const historyRes = await app.inject({
      method: 'GET',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(historyRes.statusCode).toBe(200);
    const historyItem = historyRes.json().items[0];
    expect(historyItem).toMatchObject({
      id: trip.id,
      itineraryId: itineraryAId,
      dayNo: 1,
      status: 'ended',
      visitedCount: 1,
      skippedCount: 0,
      stopCount: 3,
    });
    expect(historyItem.stops).toBeUndefined();

    // DELETE ended trip -> 204
    const delEnded = await app.inject({
      method: 'DELETE',
      url: `/v1/live-trips/${trip.id}`,
      headers: { authorization: `Bearer ${userAToken}` },
    });
    expect(delEnded.statusCode).toBe(204);
  });

  it('NFR-014: GET /v1/live-trips/:tripId/routes falls back to estimated on adapter error or 2s timeout', async () => {
    const started = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: itineraryAId, dayNo: 1 },
    });
    expect(started.statusCode).toBe(201);
    const tripId = started.json().id as string;

    const origDirections = app.routingAdapter.directions;
    try {
      // Case 1: Adapter throws
      app.routingAdapter.directions = async () => {
        throw new Error('OSRM down');
      };
      const errFallback = await app.inject({
        method: 'GET',
        url: `/v1/live-trips/${tripId}/routes`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(errFallback.statusCode).toBe(200);
      expect(errFallback.json().legs).toHaveLength(2);
      expect(errFallback.json().legs[0]).toMatchObject({
        source: 'estimated',
        geometry: null,
      });

      // Case 2: Adapter hangs past 2s timeout
      app.routingAdapter.directions = () => new Promise(() => {});
      const timeoutFallback = await app.inject({
        method: 'GET',
        url: `/v1/live-trips/${tripId}/routes`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(timeoutFallback.statusCode).toBe(200);
      expect(timeoutFallback.json().legs).toHaveLength(2);
      expect(timeoutFallback.json().legs[0]).toMatchObject({
        source: 'estimated',
        geometry: null,
      });
    } finally {
      app.routingAdapter.directions = origDirections;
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

  it('FR-096, AC-023: native WebSocket ticket auth, single-use, superseding, ping/pong, stop.mark, REST sync, and end close', async () => {
    const startRes = await app.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: itineraryAId, dayNo: 1 },
    });
    expect(startRes.statusCode).toBe(201);
    const trip = startRes.json();
    const tripId = trip.id as string;

    try {
      // Invalid ticket -> 4401
      const badClient = await openWsClient(`${wsBaseUrl}/v1/live-trips/${tripId}/ws`);
      badClient.sendJson({ type: 'auth', payload: { ticket: 'invalid-ticket-xyz' } });
      const badErr = await badClient.nextMessage();
      expect(badErr).toMatchObject({ type: 'error', payload: { code: 'invalid_ticket' } });
      const badClose = await badClient.waitForClose();
      expect(badClose.code).toBe(4401);

      // Mint ticket 1 and connect client 1
      const t1Res = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/ws-ticket`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(t1Res.statusCode).toBe(200);
      const t1 = t1Res.json().ticket as string;
      expect(t1Res.json().expiresInS).toBe(30);
      expect(t1Res.json().wsPath).toBe(`/v1/live-trips/${tripId}/ws`);

      const ws1 = await openWsClient(`${wsBaseUrl}/v1/live-trips/${tripId}/ws`);
      ws1.sendJson({ type: 'auth', payload: { ticket: t1 } });
      const state1 = await ws1.nextMessage();
      expect(state1.type).toBe('trip.state');
      expect((state1.payload as { id: string }).id).toBe(tripId);

      // Reusing t1 fails with 4401 (GETDEL single-use)
      const reuseWs = await openWsClient(`${wsBaseUrl}/v1/live-trips/${tripId}/ws`);
      reuseWs.sendJson({ type: 'auth', payload: { ticket: t1 } });
      const reuseErr = await reuseWs.nextMessage();
      expect(reuseErr).toMatchObject({ type: 'error', payload: { code: 'invalid_ticket' } });
      expect((await reuseWs.waitForClose()).code).toBe(4401);

      // Mint ticket 2 -> supersedes ws1 with 4409
      const t2Res = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/ws-ticket`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      const ws2 = await openWsClient(`${wsBaseUrl}/v1/live-trips/${tripId}/ws`);
      ws2.sendJson({ type: 'auth', payload: { ticket: t2Res.json().ticket } });

      const ws1ClosedMsg = await ws1.nextMessage();
      expect(ws1ClosedMsg).toEqual({
        type: 'session.closed',
        payload: { reason: 'superseded' },
      });
      expect((await ws1.waitForClose()).code).toBe(4409);

      const state2 = await ws2.nextMessage();
      expect(state2.type).toBe('trip.state');

      // Ping / pong
      const pingTs = '2026-11-25T16:00:00.000Z';
      ws2.sendJson({ type: 'ping', payload: { ts: pingTs } });
      const pong = await ws2.nextMessage();
      expect(pong).toEqual({ type: 'pong', payload: { ts: pingTs } });

      // WS stop.mark -> receives trip.state and stop.mark.ack
      ws2.sendJson({
        type: 'stop.mark',
        requestId: 'req-mark-1',
        payload: {
          stopId: trip.stops[0].id,
          status: 'visited',
          expectedVersion: 1,
          idempotencyKey: `ws-mark-${randomUUID()}`,
        },
      });
      const m1 = await ws2.nextMessage();
      const m2 = await ws2.nextMessage();
      const byType = new Map([[m1.type, m1], [m2.type, m2]]);
      expect(byType.get('trip.state')).toBeTruthy();
      expect(byType.get('stop.mark.ack')).toMatchObject({
        type: 'stop.mark.ack',
        requestId: 'req-mark-1',
        payload: { ok: true },
      });

      // REST fallback PATCH pushes trip.state to open ws2 (AC-023)
      const restPatch = await app.inject({
        method: 'PATCH',
        url: `/v1/live-trips/${tripId}/stops/${trip.stops[1].id}`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { status: 'skipped', expectedVersion: 2 },
      });
      expect(restPatch.statusCode).toBe(200);
      const pushedState = await ws2.nextMessage();
      expect(pushedState.type).toBe('trip.state');
      expect((pushedState.payload as { version: number }).version).toBe(3);

      // End trip closes ws2 with 1000 + session.closed { reason: 'trip_ended' }
      const endRes = await app.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(endRes.statusCode).toBe(200);

      const endFrame1 = await ws2.nextMessage();
      const endFrame2 = await ws2.nextMessage();
      expect(endFrame1.type).toBe('trip.state');
      expect(endFrame2).toEqual({
        type: 'session.closed',
        payload: { reason: 'trip_ended' },
      });
      expect((await ws2.waitForClose()).code).toBe(1000);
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

  it('FR-066..068, FR-097, AC-012: WS position triggers arrival.detected before trip.state and discards lastFix after idle TTL', async () => {
    const customApp = Fastify({ logger: false }).withTypeProvider<TypeBoxTypeProvider>();
    await customApp.register(rateLimit, { global: false });
    await customApp.register(websocket);
    await customApp.register(errorHandler);
    await customApp.register(dbPlugin);
    await customApp.register(redisPlugin);
    await customApp.register(authPlugin);
    await customApp.register(routingPlugin);

    const customHub = new TripEventsHub(customApp.redis);
    customApp.addHook('onClose', async () => {
      await customHub.close();
    });
    await customApp.register(liveTripsRoutes, {
      eventsHub: customHub,
      detectorConfig: { dwellMs: 40, minGoodFixes: 2 },
      wsTimeouts: { positionTtlMs: 120, sweepIntervalMs: 40 },
    });

    const customAddr = await customApp.listen({ port: 0, host: '127.0.0.1' });
    const customWsBase = customAddr.replace(/^http/, 'ws');

    const startRes = await customApp.inject({
      method: 'POST',
      url: '/v1/live-trips',
      headers: { authorization: `Bearer ${userAToken}` },
      payload: { itineraryId: itineraryAId, dayNo: 1 },
    });
    expect(startRes.statusCode).toBe(201);
    const trip = startRes.json();
    const tripId = trip.id as string;

    try {
      const ticketRes = await customApp.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/ws-ticket`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      const ws = await openWsClient(`${customWsBase}/v1/live-trips/${tripId}/ws`);
      ws.sendJson({ type: 'auth', payload: { ticket: ticketRes.json().ticket } });
      expect((await ws.nextMessage()).type).toBe('trip.state');

      // Send 2 good fixes near place1Id (15.491, 73.821) separated by >= 40ms
      ws.sendJson({
        type: 'position',
        payload: {
          lat: 15.491,
          lng: 73.821,
          accuracyM: 10,
          ts: new Date().toISOString(),
        },
      });
      await new Promise((r) => setTimeout(r, 60));
      ws.sendJson({
        type: 'position',
        payload: {
          lat: 15.49105,
          lng: 73.82105,
          accuracyM: 10,
          ts: new Date().toISOString(),
        },
      });

      const firstMsg = await ws.nextMessage();
      const secondMsg = await ws.nextMessage();
      expect(firstMsg).toMatchObject({
        type: 'arrival.detected',
        payload: { stopId: trip.stops[0].id },
      });
      expect(secondMsg.type).toBe('trip.state');
      const updatedTrip = secondMsg.payload as {
        version: number;
        currentStopId: string;
        stops: Array<{ status: string; visitedBy: string | null }>;
      };
      expect(updatedTrip.stops[0]).toMatchObject({ status: 'visited', visitedBy: 'auto' });
      expect(updatedTrip.currentStopId).toBe(trip.stops[1].id);

      // Wait past 120ms positionTtlMs + 40ms sweep -> lastFix discarded -> alternatives.request returns no_position
      await new Promise((r) => setTimeout(r, 220));
      ws.sendJson({
        type: 'alternatives.request',
        requestId: 'alt-after-ttl',
        payload: { limit: 5 },
      });
      const altResp = await ws.nextMessage();
      expect(altResp).toEqual({
        type: 'alternatives.response',
        requestId: 'alt-after-ttl',
        payload: { ok: false, code: 'no_position' },
      });

      ws.close();
      await ws.waitForClose();
    } finally {
      await customApp.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      await customApp.inject({
        method: 'DELETE',
        url: `/v1/live-trips/${tripId}`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      await customApp.close();
    }
  });

  it('NFR-031, NFR-032, BR-019, AC-022: full live trip leaves zero coordinates in Postgres, Redis, or captured pino logs', async () => {
    const capturedLogs: string[] = [];
    const captureStream = new Writable({
      write(chunk, _encoding, callback) {
        capturedLogs.push(chunk.toString('utf-8'));
        callback();
      },
    });

    const STRIP_PARAMS = new Set(['near', 'lat', 'lng', 'bbox']);
    const loggedApp = await buildApp({
      logger: {
        level: 'trace',
        stream: captureStream,
        redact: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
        ],
        serializers: {
          req(raw: Record<string, unknown>) {
            let url = (raw.url as string) ?? '';
            try {
              const parsed = new URL(url, 'http://localhost');
              for (const param of STRIP_PARAMS) {
                parsed.searchParams.delete(param);
              }
              url = parsed.pathname + (parsed.search || '');
            } catch {
              // ignore
            }
            return {
              method: raw.method,
              url,
            };
          },
        },
      },
    });

    const loggedAddr = await loggedApp.listen({ port: 0, host: '127.0.0.1' });
    const loggedWsBase = loggedAddr.replace(/^http/, 'ws');

    // Distinctive sentinel coordinates that do not match any DB place
    const sentinelCoords = [
      { lat: 15.4987654, lng: 73.8123456 },
      { lat: 15.4765432, lng: 73.8345678 },
      { lat: 15.4876543, lng: 73.8234567 },
    ];
    const sentinelTokens = [
      '15.4987654',
      '73.8123456',
      '15.49876',
      '73.81234',
      '15.4765432',
      '73.8345678',
      '15.47654',
      '73.83456',
      '15.4876543',
      '73.8234567',
      '15.48765',
      '73.82345',
    ];

    let tripId: string | null = null;
    try {
      const startRes = await loggedApp.inject({
        method: 'POST',
        url: '/v1/live-trips',
        headers: { authorization: `Bearer ${userAToken}` },
        payload: { itineraryId: itineraryAId, dayNo: 1 },
      });
      expect(startRes.statusCode).toBe(201);
      const trip = startRes.json();
      tripId = trip.id as string;

      const ticketRes = await loggedApp.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/ws-ticket`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(ticketRes.statusCode).toBe(200);

      const ws = await openWsClient(`${loggedWsBase}/v1/live-trips/${tripId}/ws`);
      ws.sendJson({ type: 'auth', payload: { ticket: ticketRes.json().ticket } });
      expect((await ws.nextMessage()).type).toBe('trip.state');

      // Send both accuracy-rejected and accepted position frames
      ws.sendJson({
        type: 'position',
        payload: {
          lat: sentinelCoords[1]!.lat,
          lng: sentinelCoords[1]!.lng,
          accuracyM: 95,
          ts: new Date().toISOString(),
        },
      });
      ws.sendJson({
        type: 'position',
        payload: {
          lat: sentinelCoords[0]!.lat,
          lng: sentinelCoords[0]!.lng,
          accuracyM: 12,
          ts: new Date().toISOString(),
        },
      });

      // Trigger WS alternatives.request using transient in-memory lastFix
      ws.sendJson({
        type: 'alternatives.request',
        requestId: 'privacy-alt-ws',
        payload: { limit: 5, maxStraightLineM: 10000 },
      });
      const altWsRes = await ws.nextMessage();
      expect(altWsRes).toMatchObject({
        type: 'alternatives.response',
        requestId: 'privacy-alt-ws',
        payload: { ok: true },
      });

      // Trigger HTTP alternatives/search with sentinel origin
      const altHttpRes = await loggedApp.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/alternatives/search`,
        headers: { authorization: `Bearer ${userAToken}` },
        payload: {
          origin: sentinelCoords[2],
          limit: 5,
          maxStraightLineM: 10000,
        },
      });
      expect(altHttpRes.statusCode).toBe(200);

      // Mark stop over WS and end trip over REST
      ws.sendJson({
        type: 'stop.mark',
        requestId: 'privacy-mark',
        payload: {
          stopId: trip.stops[0].id,
          status: 'visited',
          expectedVersion: 1,
          idempotencyKey: `priv-mark-${randomUUID()}`,
        },
      });
      await ws.nextMessage();
      await ws.nextMessage();

      const endRes = await loggedApp.inject({
        method: 'POST',
        url: `/v1/live-trips/${tripId}/end`,
        headers: { authorization: `Bearer ${userAToken}` },
      });
      expect(endRes.statusCode).toBe(200);
      await ws.waitForClose();

      // 1. Scan ALL Postgres public tables
      const { rows: tables } = await loggedApp.pg.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
      );
      expect(tables.length).toBeGreaterThan(0);

      for (const { table_name } of tables) {
        const quoted = `"${table_name.replace(/"/g, '""')}"`;
        const { rows } = await loggedApp.pg.query<{ row_text: string }>(
          `SELECT row_to_json(t)::text AS row_text FROM ${quoted} t`,
        );
        for (const row of rows) {
          for (const token of sentinelTokens) {
            expect(row.row_text).not.toContain(token);
          }
        }
      }

      // 2. Scan ALL Redis keys & values
      const keys: string[] = [];
      let scanCursor = '0';
      do {
        const [nextCursor, batch] = await loggedApp.redis.scan(scanCursor, 'COUNT', 200);
        scanCursor = nextCursor;
        keys.push(...batch);
      } while (scanCursor !== '0');

      for (const key of keys) {
        for (const token of sentinelTokens) {
          expect(key).not.toContain(token);
        }
        const keyType = await loggedApp.redis.type(key);
        let serializedValue = '';
        if (keyType === 'string') {
          serializedValue = (await loggedApp.redis.get(key)) ?? '';
        } else if (keyType === 'list') {
          serializedValue = JSON.stringify(await loggedApp.redis.lrange(key, 0, -1));
        } else if (keyType === 'hash') {
          serializedValue = JSON.stringify(await loggedApp.redis.hgetall(key));
        } else if (keyType === 'set') {
          serializedValue = JSON.stringify(await loggedApp.redis.smembers(key));
        } else if (keyType === 'zset') {
          serializedValue = JSON.stringify(await loggedApp.redis.zrange(key, 0, -1));
        } else if (keyType === 'stream') {
          serializedValue = JSON.stringify(await loggedApp.redis.xrange(key, '-', '+'));
        }
        for (const token of sentinelTokens) {
          expect(serializedValue).not.toContain(token);
        }
      }

      // 3. Scan ALL captured pino logs
      const allLogs = capturedLogs.join('');
      expect(allLogs.length).toBeGreaterThan(0);
      for (const token of sentinelTokens) {
        expect(allLogs).not.toContain(token);
      }
    } finally {
      if (tripId) {
        await loggedApp.inject({
          method: 'POST',
          url: `/v1/live-trips/${tripId}/end`,
          headers: { authorization: `Bearer ${userAToken}` },
        });
        await loggedApp.inject({
          method: 'DELETE',
          url: `/v1/live-trips/${tripId}`,
          headers: { authorization: `Bearer ${userAToken}` },
        });
      }
      await loggedApp.close();
    }
  });
});
