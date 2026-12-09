import './load-env.js';
import { createServer, type Server } from 'node:http';
import { Redis } from 'ioredis';
import pino, { type Logger } from 'pino';
import { HttpMediaCallbackClient } from './adapters/callback-client.js';
import { SharpImageTranscoder } from './adapters/image-transcoder.js';
import { S3HttpStorageClient } from './adapters/s3-client.js';
import { loadConfig } from './config.js';
import { DefaultSafetyScanner } from './domain/safety-scanner.js';
import { MediaStreamConsumer } from './worker/stream-consumer.js';

/**
 * Starts a minimal HTTP health endpoint when `PORT` is provided by a PaaS
 * (e.g. Render Web Service), keeping worker deployments healthy without affecting CLI/Docker runs.
 */
function startHealthServer(portRaw: string | undefined, logger: Logger): Server | null {
  if (!portRaw) return null;
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isFinite(port) || port < 1) return null;

  const server = createServer((req, res) => {
    if (req.url === '/' || req.url === '/healthz') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok"}');
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.listen(port, '0.0.0.0', () => {
    logger.info({ port }, 'media worker health server listening');
  });

  return server;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({ level: config.logLevel });

  const redis = new Redis(config.redisUrl, {
    maxRetriesPerRequest: null,
  });

  redis.on('error', (err) => {
    logger.warn({ err }, 'redis connection error');
  });

  const storage = new S3HttpStorageClient({
    endpoint: config.s3Endpoint,
    accessKey: config.s3AccessKey,
    secretKey: config.s3SecretKey,
    region: config.s3Region,
  });

  const transcoder = new SharpImageTranscoder({
    libvipsConcurrency: 1,
  });

  const safetyScanner = new DefaultSafetyScanner();

  const callbackClient = new HttpMediaCallbackClient({
    apiBaseUrl: config.apiBaseUrl,
    serviceToken: config.mediaServiceToken,
  });

  const consumer = new MediaStreamConsumer({
    redis,
    deps: {
      storage,
      transcoder,
      safetyScanner,
      callbackClient,
    },
    logger,
    consumerName: config.consumerName,
    concurrency: config.workerConcurrency,
    claimMinIdleMs: config.claimMinIdleMs,
  });

  const healthServer = startHealthServer(process.env.PORT, logger);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down media worker');
    await consumer.stop();
    if (healthServer) {
      await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    }
    await redis.quit().catch(() => redis.disconnect());
  };

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  logger.info(
    {
      consumerName: config.consumerName,
      concurrency: config.workerConcurrency,
      claimMinIdleMs: config.claimMinIdleMs,
    },
    'starting media worker',
  );

  await consumer.run();
}

main().catch((err) => {
  console.error('Fatal media worker error:', err);
  process.exit(1);
});
