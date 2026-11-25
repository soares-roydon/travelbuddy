import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createTestApp } from '../helpers/createTestApp.js';

describe('Routes API (FR-037, FR-051, FR-055, NFR-014)', () => {
  let app: FastifyInstance;
  const createdUserIds: string[] = [];
  let userToken: string;

  beforeAll(async () => {
    app = await createTestApp();
    const suffix = randomUUID().replace(/-/g, '').slice(0, 12);
    const { rows } = await app.pg.query<{ id: string }>(
      `INSERT INTO users (email, username, display_name)
       VALUES ($1, $2, 'Routes Tester')
       RETURNING id`,
      [`routes_${suffix}@example.com`, `routes_${suffix}`],
    );
    const id = rows[0]!.id;
    createdUserIds.push(id);
    userToken = app.jwt.sign({ sub: id });
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await app.pg.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
    }
    await app.close();
  });

  it('returns 401 unauthorized without access token', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/routes/directions',
      payload: {
        origin: { lat: 15.492, lng: 73.7736 },
        destination: { lat: 15.5553, lng: 73.7517 },
      },
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().code).toBe('unauthorized');
  });

  it('returns 400 validation_failed for invalid coordinates or extra properties', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/routes/directions',
      headers: { authorization: `Bearer ${userToken}` },
      payload: {
        origin: { lat: 95, lng: 73.7736 },
        destination: { lat: 15.5553, lng: 73.7517 },
        extra: 'nope',
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('validation_failed');
  });

  it('FR-051, NFR-014: returns stubbed estimated directions and respects mocked road directions', async () => {
    const origDirections = app.routingAdapter.directions;

    try {
      const stubRes = await app.inject({
        method: 'POST',
        url: '/v1/routes/directions',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          origin: { lat: 15.492, lng: 73.7736 },
          destination: { lat: 15.5553, lng: 73.7517 },
        },
      });
      expect(stubRes.statusCode).toBe(200);
      expect(stubRes.headers['cache-control']).toBe('no-store');
      expect(stubRes.json()).toMatchObject({
        source: 'estimated',
        geometry: null,
      });
      expect(stubRes.json().distanceM).toBeGreaterThan(0);
      expect(stubRes.json().durationS).toBeGreaterThan(0);

      app.routingAdapter.directions = vi.fn().mockResolvedValue({
        distanceM: 9500,
        durationS: 840,
        source: 'road',
        geometry: 'mock_polyline_abc',
      });

      const roadRes = await app.inject({
        method: 'POST',
        url: '/v1/routes/directions',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          origin: { lat: 15.492, lng: 73.7736 },
          destination: { lat: 15.5553, lng: 73.7517 },
        },
      });
      expect(roadRes.statusCode).toBe(200);
      expect(roadRes.json()).toEqual({
        distanceM: 9500,
        durationS: 840,
        source: 'road',
        geometry: 'mock_polyline_abc',
      });
    } finally {
      app.routingAdapter.directions = origDirections;
    }
  });

  it('NFR-014: falls back to estimated directions when routingAdapter throws', async () => {
    const origDirections = app.routingAdapter.directions;
    app.routingAdapter.directions = vi.fn().mockRejectedValue(new Error('timeout'));

    try {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/routes/directions',
        headers: { authorization: `Bearer ${userToken}` },
        payload: {
          origin: { lat: 15.492, lng: 73.7736 },
          destination: { lat: 15.5553, lng: 73.7517 },
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().source).toBe('estimated');
      expect(res.json().geometry).toBeNull();
      expect(res.json().distanceM).toBeGreaterThan(0);
    } finally {
      app.routingAdapter.directions = origDirections;
    }
  });
});
