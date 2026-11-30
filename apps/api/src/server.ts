// §2.9, NFR-030, NFR-031 — Custom pino req serializer strips location query params
import './load-env.js';
import { buildApp } from './app.js';
import { createApiLoggerOptions } from './shared/logger.js';

const app = await buildApp({
  logger: createApiLoggerOptions(),
});

const port = parseInt(process.env.PORT ?? '3001', 10);
const host = process.env.HOST ?? '0.0.0.0';

await app.listen({ port, host });
