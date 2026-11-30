import fp from 'fastify-plugin';
import pg from 'pg';

declare module 'fastify' {
  interface FastifyInstance {
    pg: pg.Pool;
  }
}

const LOCAL_PG_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * Builds pg.Pool options compatible with both local Postgres and managed TLS hosts
 * (e.g. Supabase pooler on Vercel serverless) without pg-connection-string rejecting
 * managed intermediate certificates.
 */
export function buildPgPoolConfig(connectionString?: string): pg.PoolConfig {
  const max = process.env.VERCEL ? 5 : 10;
  if (!connectionString) {
    return { max };
  }

  try {
    const parsed = new URL(connectionString);
    const isLocal = LOCAL_PG_HOSTS.has(parsed.hostname.toLowerCase());
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();

    if (!isLocal && sslMode !== 'disable' && sslMode !== 'verify-full' && !parsed.searchParams.has('sslrootcert')) {
      parsed.searchParams.set('sslmode', 'no-verify');
    }

    return {
      connectionString: parsed.toString(),
      max,
    };
  } catch {
    return { connectionString, max };
  }
}

export const dbPlugin = fp(async (app) => {
  const pool = new pg.Pool(buildPgPoolConfig(process.env.DATABASE_URL));

  app.decorate('pg', pool);

  app.addHook('onClose', async () => {
    await pool.end();
  });
});
