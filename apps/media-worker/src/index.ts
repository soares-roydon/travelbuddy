import './load-env.js';
import { Redis } from 'ioredis';
import pino from 'pino';
import { HttpMediaCallbackClient } from './adapters/callback-client.js';
import { SharpImageTranscoder } from './adapters/image-transcoder.js';
import { S3HttpStorageClient } from './adapters/s3-client.js';
import { loadConfig } from './config.js';
import { DefaultSafetyScanner } from './domain/safety-scanner.js';
import { MediaStreamConsumer } from './worker/stream-consumer.js';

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

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'shutting down media worker');
    await consumer.stop();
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
