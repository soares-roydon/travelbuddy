import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createTestApp } from '../helpers/createTestApp.js';
import { seedTaxonomy } from '../../../../db/seed/seed.js';

describe('Taxonomy routes (FR-017, FR-020, FR-022, FR-099, AC-004)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createTestApp();
    const client = await app.pg.connect();
    try {
      await seedTaxonomy(client);
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /v1/taxonomy', () => {
    it('FR-017/FR-099/AC-004: returns all 11 groups and 42 interests ordered by sortOrder with caching headers', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/taxonomy',
      });

      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=3600');
      expect(res.headers['etag']).toBeDefined();

      const body = res.json<{
        groups: Array<{
          id: string;
          slug: string;
          name: string;
          interests: Array<{ id: string; slug: string; name: string; groupId: string }>;
        }>;
      }>();

      expect(body.groups).toHaveLength(11);
      expect(body.groups.map((g) => g.slug)).toEqual([
        'historical',
        'heritage',
        'food',
        'drink',
        'entertainment',
        'nature',
        'religious',
        'adventure',
        'water_sports',
        'shopping',
        'wellness',
      ]);

      const totalInterests = body.groups.reduce((sum, g) => sum + g.interests.length, 0);
      expect(totalInterests).toBe(42);

      for (const group of body.groups) {
        expect(group.interests.length).toBeGreaterThan(0);
        for (const interest of group.interests) {
          expect(interest.groupId).toBe(group.id);
        }
      }
    });

    it('returns 304 Not Modified when If-None-Match matches ETag', async () => {
      const first = await app.inject({ method: 'GET', url: '/v1/taxonomy' });
      const etag = first.headers['etag'] as string;
      expect(etag).toBeDefined();

      const second = await app.inject({
        method: 'GET',
        url: '/v1/taxonomy',
        headers: { 'if-none-match': etag },
      });

      expect(second.statusCode).toBe(304);
      expect(second.headers['etag']).toBe(etag);
      expect(second.headers['cache-control']).toBe('public, max-age=3600');
    });

    it('returns 400 validation_failed on unknown query parameters', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/v1/taxonomy?unexpected=1',
      });

      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('validation_failed');
    });
  });
});
