import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { InternalMediaResultBody } from '@travelbuddy/contracts';
import { Redis } from 'ioredis';
import pino from 'pino';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { HttpMediaCallbackClient } from '../src/adapters/callback-client.js';
import { SharpImageTranscoder } from '../src/adapters/image-transcoder.js';
import { assertValidInternalMediaResultBody } from '../src/domain/job-schema.js';
import { inspectWebpMetadataChunks } from '../src/domain/metadata-strip.js';
import { DefaultSafetyScanner } from '../src/domain/safety-scanner.js';
import type { MediaJob, ObjectStorage } from '../src/domain/types.js';
import { MediaStreamConsumer } from '../src/worker/stream-consumer.js';

const SERVICE_TOKEN = 'test-media-service-token-32chars';

describe('Media worker Redis Stream integration (FR-087, FR-105, NFR-008, AC-017)', () => {
  let redis: Redis;
  let server: ReturnType<typeof createServer>;
  let apiBaseUrl: string;

  const testPrefix = `test:media:${randomUUID().slice(0, 8)}`;
  const streamKey = `${testPrefix}:jobs`;
  const deadLetterStream = `${testPrefix}:dead`;
  const groupName = 'media-workers';

  const logger = pino({ level: 'silent' });
  const transcoder = new SharpImageTranscoder({ libvipsConcurrency: 1 });
  const safetyScanner = new DefaultSafetyScanner();

  // Stubbed S3 state
  const objects = new Map<string, Buffer>();
  const deletedKeys: string[] = [];
  let getDelayMs = 0;
  let currentGets = 0;
  let maxConcurrentGets = 0;

  const stubStorage: ObjectStorage = {
    async getObject(bucket, key) {
      currentGets++;
      if (currentGets > maxConcurrentGets) {
        maxConcurrentGets = currentGets;
      }
      try {
        if (getDelayMs > 0) {
          await new Promise((r) => setTimeout(r, getDelayMs));
        }
        const buf = objects.get(`${bucket}/${key}`);
        if (!buf) throw new Error(`S3 object not found: ${bucket}/${key}`);
        return buf;
      } finally {
        currentGets--;
      }
    },
    async putObject(bucket, key, body) {
      objects.set(`${bucket}/${key}`, body);
    },
    async deleteObject(bucket, key) {
      deletedKeys.push(key);
      objects.delete(`${bucket}/${key}`);
    },
  };

  // Stubbed internal callback server state
  const receivedCallbacks: Array<{ auth: string | undefined; body: InternalMediaResultBody }> = [];
  let callbackStatusOverride: number[] = [];

  async function handleCallback(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST' || req.url !== '/internal/v1/media/results') {
      res.statusCode = 404;
      res.end('not found');
      return;
    }

    const auth = req.headers.authorization;
    if (auth !== `Bearer ${SERVICE_TOKEN}`) {
      res.statusCode = 401;
      res.end(JSON.stringify({ code: 'unauthorized' }));
      return;
    }

    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as InternalMediaResultBody;
    assertValidInternalMediaResultBody(parsed);

    const nextStatus = callbackStatusOverride.shift() ?? 204;
    if (nextStatus === 204) {
      receivedCallbacks.push({ auth, body: parsed });
    }
    res.statusCode = nextStatus;
    res.end();
  }

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', {
      maxRetriesPerRequest: 2,
    });
    await redis.ping();

    server = createServer((req, res) => {
      void handleCallback(req, res);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    apiBaseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    objects.clear();
    deletedKeys.length = 0;
    receivedCallbacks.length = 0;
    callbackStatusOverride = [];
    getDelayMs = 0;
    currentGets = 0;
    maxConcurrentGets = 0;
    await redis.del(streamKey, deadLetterStream);
  });

  afterAll(async () => {
    if (redis) {
      await redis.del(streamKey, deadLetterStream).catch(() => {});
      await redis.quit().catch(() => redis.disconnect());
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  function createConsumer(overrides: Partial<ConstructorParameters<typeof MediaStreamConsumer>[0]> = {}) {
    return new MediaStreamConsumer({
      redis,
      deps: {
        storage: stubStorage,
        transcoder,
        safetyScanner,
        callbackClient: new HttpMediaCallbackClient({
          apiBaseUrl,
          serviceToken: SERVICE_TOKEN,
          timeoutMs: 2_000,
        }),
      },
      logger,
      consumerName: `test-consumer-${randomUUID().slice(0, 6)}`,
      streamKey,
      groupName,
      deadLetterStream,
      claimMinIdleMs: 120_000,
      claimIntervalMs: 50,
      blockMs: 50,
      maxAttempts: 3,
      concurrency: 2,
      ...overrides,
    });
  }

  async function enqueueJob(job: MediaJob): Promise<string> {
    const id = await redis.xadd(streamKey, '*', 'payload', JSON.stringify(job));
    return id!;
  }

  it('processes review_photo and profile_image via XREADGROUP, deletes rawKey, posts callback, and XACKs', async () => {
    const photoId = randomUUID();
    const avatarId = randomUUID();
    const jpegBuf = await sharp({
      create: { width: 1000, height: 500, channels: 3, background: { r: 80, g: 140, b: 200 } },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const pngBuf = await sharp({
      create: { width: 600, height: 400, channels: 4, background: { r: 20, g: 200, b: 90, alpha: 1 } },
    })
      .png()
      .toBuffer();

    objects.set(`travelbuddy-media/uploads/raw/${photoId}`, jpegBuf);
    objects.set(`travelbuddy-media/uploads/raw/${avatarId}`, pngBuf);

    await enqueueJob({
      uploadId: photoId,
      purpose: 'review_photo',
      bucket: 'travelbuddy-media',
      rawKey: `uploads/raw/${photoId}`,
      declaredContentType: 'image/jpeg',
      declaredSizeBytes: jpegBuf.byteLength,
      attempt: 1,
    });
    await enqueueJob({
      uploadId: avatarId,
      purpose: 'profile_image',
      bucket: 'travelbuddy-media',
      rawKey: `uploads/raw/${avatarId}`,
      declaredContentType: 'image/png',
      declaredSizeBytes: pngBuf.byteLength,
      attempt: 1,
    });

    const consumer = createConsumer();
    await consumer.processBatchOnce();

    expect(deletedKeys).toContain(`uploads/raw/${photoId}`);
    expect(deletedKeys).toContain(`uploads/raw/${avatarId}`);
    expect(objects.has(`travelbuddy-media/uploads/raw/${photoId}`)).toBe(false);
    expect(objects.has(`travelbuddy-media/uploads/raw/${avatarId}`)).toBe(false);

    const largePhoto = objects.get(`travelbuddy-media/photos/${photoId}/large.webp`);
    expect(largePhoto).toBeDefined();
    expect(inspectWebpMetadataChunks(largePhoto!)).toEqual([]);

    expect(objects.has(`travelbuddy-media/avatars/${avatarId}/thumb.webp`)).toBe(true);
    expect(objects.has(`travelbuddy-media/avatars/${avatarId}/medium.webp`)).toBe(true);

    expect(receivedCallbacks).toHaveLength(2);
    expect(receivedCallbacks.find((c) => c.body.uploadId === photoId)?.body).toMatchObject({
      status: 'ready',
      width: 500,
      height: 1000,
    });
    expect(receivedCallbacks.find((c) => c.body.uploadId === avatarId)?.body).toMatchObject({
      status: 'ready',
      width: 600,
      height: 400,
    });

    const pending = await redis.xpending(streamKey, groupName);
    expect((pending as [number, ...unknown[]])[0]).toBe(0);
  });

  it('rejects invalid uploads (unsupported_type, unsafe), deletes rawKey, sends callback, and XACKs', async () => {
    const mismatchId = randomUUID();
    const unsafeId = randomUUID();

    const pngBuf = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();

    const unsafeBuf = Buffer.concat([
      pngBuf,
      Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'),
    ]);

    objects.set(`travelbuddy-media/uploads/raw/${mismatchId}`, pngBuf);
    objects.set(`travelbuddy-media/uploads/raw/${unsafeId}`, unsafeBuf);

    await enqueueJob({
      uploadId: mismatchId,
      purpose: 'review_photo',
      bucket: 'travelbuddy-media',
      rawKey: `uploads/raw/${mismatchId}`,
      declaredContentType: 'image/jpeg',
      declaredSizeBytes: pngBuf.byteLength,
      attempt: 1,
    });
    await enqueueJob({
      uploadId: unsafeId,
      purpose: 'profile_image',
      bucket: 'travelbuddy-media',
      rawKey: `uploads/raw/${unsafeId}`,
      declaredContentType: 'image/png',
      declaredSizeBytes: unsafeBuf.byteLength,
      attempt: 1,
    });

    const consumer = createConsumer();
    await consumer.processBatchOnce();

    expect(deletedKeys).toContain(`uploads/raw/${mismatchId}`);
    expect(deletedKeys).toContain(`uploads/raw/${unsafeId}`);
    expect(receivedCallbacks.map((c) => c.body)).toEqual(
      expect.arrayContaining([
        { uploadId: mismatchId, status: 'rejected', rejectionReason: 'unsupported_type' },
        { uploadId: unsafeId, status: 'rejected', rejectionReason: 'unsafe' },
      ]),
    );

    const pending = await redis.xpending(streamKey, groupName);
    expect((pending as [number, ...unknown[]])[0]).toBe(0);
  });

  it('does not lose messages on callback failure, retries, and moves to media:dead after 3 failed attempts', async () => {
    const uploadId = randomUUID();
    const pngBuf = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 40, g: 50, b: 60 } },
    })
      .png()
      .toBuffer();
    objects.set(`travelbuddy-media/uploads/raw/${uploadId}`, pngBuf);

    // Fail 3 callback attempts -> triggers dead-lettering
    callbackStatusOverride = [503, 503, 503];

    await enqueueJob({
      uploadId,
      purpose: 'profile_image',
      bucket: 'travelbuddy-media',
      rawKey: `uploads/raw/${uploadId}`,
      declaredContentType: 'image/png',
      declaredSizeBytes: pngBuf.byteLength,
      attempt: 1,
    });

    const consumer = createConsumer({ concurrency: 1 });
    await consumer.processBatchOnce(); // attempt 1 fails -> re-enqueues attempt 2
    expect(objects.has(`travelbuddy-media/uploads/raw/${uploadId}`)).toBe(true);
    await consumer.processBatchOnce(); // attempt 2 fails -> re-enqueues attempt 3
    expect(objects.has(`travelbuddy-media/uploads/raw/${uploadId}`)).toBe(true);
    await consumer.processBatchOnce(); // attempt 3 fails -> moves to dead-letter stream

    expect(receivedCallbacks).toHaveLength(0);
    const deadEntries = await redis.xrange(deadLetterStream, '-', '+');
    expect(deadEntries).toHaveLength(1);
    const fields = deadEntries[0]![1];
    const uploadIdx = fields.indexOf('uploadId');
    const attemptsIdx = fields.indexOf('attempts');
    expect(fields[uploadIdx + 1]).toBe(uploadId);
    expect(fields[attemptsIdx + 1]).toBe('3');

    const pending = await redis.xpending(streamKey, groupName);
    expect((pending as [number, ...unknown[]])[0]).toBe(0);
  });

  it('reclaims idle unacked messages via XAUTOCLAIM and bounds concurrency to WORKER_CONCURRENCY', async () => {
    const consumerA = createConsumer({ consumerName: 'crashed-worker' });
    await consumerA.ensureConsumerGroup();

    const stalledId = randomUUID();
    const pngBuf = await sharp({
      create: { width: 120, height: 120, channels: 3, background: { r: 90, g: 10, b: 10 } },
    })
      .png()
      .toBuffer();
    objects.set(`travelbuddy-media/uploads/raw/${stalledId}`, pngBuf);

    await enqueueJob({
      uploadId: stalledId,
      purpose: 'profile_image',
      bucket: 'travelbuddy-media',
      rawKey: `uploads/raw/${stalledId}`,
      declaredContentType: 'image/png',
      declaredSizeBytes: pngBuf.byteLength,
      attempt: 1,
    });

    // Simulate worker A reading but crashing before XACK
    await redis.xreadgroup('GROUP', groupName, 'crashed-worker', 'COUNT', 1, 'STREAMS', streamKey, '>');
    await new Promise((r) => setTimeout(r, 80));

    const consumerB = createConsumer({
      consumerName: 'recovery-worker',
      claimMinIdleMs: 50,
    });
    await consumerB.processBatchOnce();

    expect(receivedCallbacks).toHaveLength(1);
    expect(receivedCallbacks[0]?.body.uploadId).toBe(stalledId);
    expect((await redis.xpending(streamKey, groupName) as [number, ...unknown[]])[0]).toBe(0);

    // Concurrency bound test with 5 jobs and WORKER_CONCURRENCY=2
    receivedCallbacks.length = 0;
    getDelayMs = 40;
    for (let i = 0; i < 5; i++) {
      const id = randomUUID();
      objects.set(`travelbuddy-media/uploads/raw/${id}`, pngBuf);
      await enqueueJob({
        uploadId: id,
        purpose: 'profile_image',
        bucket: 'travelbuddy-media',
        rawKey: `uploads/raw/${id}`,
        declaredContentType: 'image/png',
        declaredSizeBytes: pngBuf.byteLength,
        attempt: 1,
      });
    }

    const boundedConsumer = createConsumer({ concurrency: 2, claimIntervalMs: 10_000 });
    const runPromise = boundedConsumer.run();
    const deadline = Date.now() + 5_000;
    while (receivedCallbacks.length < 5 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 20));
    }
    await boundedConsumer.stop();
    await runPromise;

    expect(receivedCallbacks).toHaveLength(5);
    expect(maxConcurrentGets).toBe(2);
  });

  it('dead-letters schema-invalid poison pills immediately', async () => {
    await redis.xadd(streamKey, '*', 'payload', '{"bad":"schema"}');

    const consumer = createConsumer();
    await consumer.processBatchOnce();

    const deadEntries = await redis.xrange(deadLetterStream, '-', '+');
    expect(deadEntries).toHaveLength(1);
    expect((await redis.xpending(streamKey, groupName) as [number, ...unknown[]])[0]).toBe(0);
  });
});
