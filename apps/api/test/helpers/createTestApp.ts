import { buildApp } from '../../src/app.js';
import type { FastifyInstance } from 'fastify';

/**
 * Creates a Fastify instance for testing.
 * Uses app.inject() — no network needed for REST tests.
 * Tests that need Postgres/Redis must have those services running (docker compose up).
 */
export async function createTestApp(): Promise<FastifyInstance> {
  const app = await buildApp({ logger: false });
  return app;
}
