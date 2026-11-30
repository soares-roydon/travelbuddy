import * as http from 'node:http';
import { describe, expect, it } from 'vitest';
import handler from '../../src/app.js';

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
