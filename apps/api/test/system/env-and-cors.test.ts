import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadRootEnv } from '../../src/load-env.js';
import { createTestApp } from '../helpers/createTestApp.js';

describe('loadRootEnv', () => {
  it('loads missing keys from .env without overwriting existing env vars', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tb-env-test-'));
    try {
      const envFile = join(dir, '.env');
      writeFileSync(
        envFile,
        [
          '# comment line',
          'CORS_ORIGINS=http://localhost:3000',
          'QUOTED_VAL="hello world"',
          'EXISTING_VAR=from_file',
        ].join('\n'),
        'utf-8',
      );

      const targetEnv: NodeJS.ProcessEnv = { EXISTING_VAR: 'from_process' };
      loadRootEnv(targetEnv, envFile);

      expect(targetEnv.CORS_ORIGINS).toBe('http://localhost:3000');
      expect(targetEnv.QUOTED_VAL).toBe('hello world');
      expect(targetEnv.EXISTING_VAR).toBe('from_process');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not throw when .env file is missing', () => {
    const targetEnv: NodeJS.ProcessEnv = {};
    expect(() => loadRootEnv(targetEnv, '/nonexistent/.env')).not.toThrow();
    expect(targetEnv).toEqual({});
  });
});

describe('CORS preflight (§2.11)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = await createTestApp();
  });

  afterAll(async () => {
    await app.close();
  });

  it('allows preflight OPTIONS for POST /v1/auth/register from CORS_ORIGINS with credentials', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/v1/auth/register',
      headers: {
        origin: 'http://localhost:3000',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });

    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
    expect(res.headers['access-control-allow-methods']).toContain('DELETE');
  });
});
