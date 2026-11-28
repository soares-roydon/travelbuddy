// §2.9, NFR-030, NFR-031 — Custom pino req serializer strips location query params
import './load-env.js';
import { buildApp } from './app.js';

const STRIP_PARAMS = new Set(['near', 'lat', 'lng', 'bbox']);

const app = await buildApp({
  logger: {
    level: process.env.LOG_LEVEL ?? 'info',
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
          // keep original URL if parsing fails
        }
        return {
          method: raw.method,
          url,
          hostname: (raw as any).hostname,
          remoteAddress: (raw as any).socket?.remoteAddress,
          remotePort: (raw as any).socket?.remotePort,
        };
      },
    },
  },
});

const port = parseInt(process.env.PORT ?? '3001', 10);
const host = process.env.HOST ?? '0.0.0.0';

await app.listen({ port, host });
