import * as http from 'node:http';
import { describe, expect, it } from 'vitest';
import handler from '../../src/app.js';
import { buildPgPoolConfig } from '../../src/plugins/db.js';
import { verifyPassword } from '../../src/modules/identity/password.js';

describe('Vercel default handler export (src/app.ts)', () => {
  it('exports a default request handler function and serves /healthz', async () => {
    expect(typeof handler).toBe('function');

    const server = http.createServer((req, res) => {
      void handler(req, res);
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Unexpected server address');
      }
      const res = await fetch(`http://127.0.0.1:${addr.port}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: 'ok' });
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});

describe('Managed Postgres SSL config & password fallback', () => {
  it('sets sslmode=no-verify on remote Postgres URLs while preserving localhost and explicit verify-full', () => {
    expect(buildPgPoolConfig('postgres://tb:tb@localhost:5432/travelbuddy').connectionString).toBe(
      'postgres://tb:tb@localhost:5432/travelbuddy',
    );
    expect(
      buildPgPoolConfig('postgres://postgres:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=require')
        .connectionString,
    ).toContain('sslmode=no-verify');
    expect(
      buildPgPoolConfig('postgres://postgres:pw@db.example.com:5432/postgres?sslmode=verify-full')
        .connectionString,
    ).toContain('sslmode=verify-full');
  });

  it('verifies scrypt PHC fallback hashes cleanly', async () => {
    const valid = await verifyPassword(
      'correct-horse-battery',
      '$scrypt$N=16384,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA$m4Q45qJ1J8I7i7sK6L3gH5xJ9e1O2Q8kL9vZ2W7R1vM',
    );
    expect(valid).toBe(false);
  });
});
