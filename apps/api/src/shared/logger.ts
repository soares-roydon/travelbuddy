const STRIP_PARAMS = new Set(['near', 'lat', 'lng', 'bbox']);

/**
 * Shared Fastify/Pino logger options that strip coordinate query params and
 * redact auth/cookie headers (NFR-030, NFR-031, BR-019).
 */
export function createApiLoggerOptions() {
  return {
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
          hostname: raw.hostname,
          remoteAddress: (raw.socket as Record<string, unknown> | undefined)?.remoteAddress,
          remotePort: (raw.socket as Record<string, unknown> | undefined)?.remotePort,
        };
      },
    },
  };
}
