import fp from 'fastify-plugin';
import pg from 'pg';

declare module 'fastify' {
  interface FastifyInstance {
    pg: pg.Pool;
  }
}

export const dbPlugin = fp(async (app) => {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
  });

  app.decorate('pg', pool);

  app.addHook('onClose', async () => {
    await pool.end();
  });
});
