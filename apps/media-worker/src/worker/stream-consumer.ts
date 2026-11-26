import type { Redis } from 'ioredis';
import type { Logger } from 'pino';
import { NonRetryableCallbackError } from '../adapters/callback-client.js';
import { parseAndValidateMediaJob } from '../domain/job-schema.js';
import { executeMediaJob, type PipelineDeps } from '../domain/pipeline.js';

export const DEFAULT_STREAM_KEY = 'media:jobs';
export const DEFAULT_GROUP_NAME = 'media-workers';
export const DEFAULT_DEAD_LETTER_STREAM = 'media:dead';
export const DEFAULT_CLAIM_MIN_IDLE_MS = 120_000; // 2 minutes (API §6.1)
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_WORKER_CONCURRENCY = 2;

export interface MediaStreamConsumerOptions {
  redis: Redis;
  deps: PipelineDeps;
  logger: Pick<Logger, 'info' | 'warn' | 'error' | 'debug'>;
  consumerName: string;
  streamKey?: string;
  groupName?: string;
  deadLetterStream?: string;
  claimMinIdleMs?: number;
  claimIntervalMs?: number;
  blockMs?: number;
  maxAttempts?: number;
  concurrency?: number;
}

type StreamEntry = [id: string, fields: string[]];

function extractPayloadField(fields: string[]): string | null {
  for (let i = 0; i < fields.length - 1; i += 2) {
    if (fields[i] === 'payload') {
      return fields[i + 1] ?? null;
    }
  }
  return null;
}

/**
 * Redis Stream consumer for `media:jobs` (group `media-workers`) with bounded
 * concurrency, XAUTOCLAIM recovery after 2 min idle, XACK only after callback
 * succeeds, and dead-lettering to `media:dead` after 3 failed attempts.
 */
export class MediaStreamConsumer {
  private readonly redis: Redis;
  private readonly deps: PipelineDeps;
  private readonly logger: Pick<Logger, 'info' | 'warn' | 'error' | 'debug'>;
  private readonly consumerName: string;
  private readonly streamKey: string;
  private readonly groupName: string;
  private readonly deadLetterStream: string;
  private readonly claimMinIdleMs: number;
  private readonly claimIntervalMs: number;
  private readonly blockMs: number;
  private readonly maxAttempts: number;
  private readonly concurrency: number;

  private stopped = false;
  private lastClaimCheckAt = 0;
  private claimCursor = '0-0';
  private readonly inFlight = new Set<Promise<void>>();

  constructor(options: MediaStreamConsumerOptions) {
    this.redis = options.redis;
    this.deps = options.deps;
    this.logger = options.logger;
    this.consumerName = options.consumerName;
    this.streamKey = options.streamKey ?? DEFAULT_STREAM_KEY;
    this.groupName = options.groupName ?? DEFAULT_GROUP_NAME;
    this.deadLetterStream = options.deadLetterStream ?? DEFAULT_DEAD_LETTER_STREAM;
    this.claimMinIdleMs = options.claimMinIdleMs ?? DEFAULT_CLAIM_MIN_IDLE_MS;
    this.claimIntervalMs = options.claimIntervalMs ?? 5_000;
    this.blockMs = options.blockMs ?? 2_000;
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
    this.concurrency = Math.max(1, options.concurrency ?? DEFAULT_WORKER_CONCURRENCY);
  }

  get activeCount(): number {
    return this.inFlight.size;
  }

  async ensureConsumerGroup(): Promise<void> {
    try {
      await this.redis.xgroup('CREATE', this.streamKey, this.groupName, '0', 'MKSTREAM');
    } catch (err) {
      const message = (err as Error).message ?? '';
      if (!message.includes('BUSYGROUP')) {
        throw err;
      }
    }
  }

  async run(): Promise<void> {
    await this.ensureConsumerGroup();
    this.stopped = false;

    while (!this.stopped) {
      if (this.inFlight.size >= this.concurrency) {
        await Promise.race(this.inFlight);
        continue;
      }

      const availableSlots = this.concurrency - this.inFlight.size;
      const now = Date.now();
      let dispatched = 0;

      if (now - this.lastClaimCheckAt >= this.claimIntervalMs) {
        this.lastClaimCheckAt = now;
        const claimed = await this.claimStaleMessages(availableSlots);
        for (const item of claimed) {
          if (this.stopped) break;
          this.dispatchEntry(item.id, item.fields, item.deliveryCount);
          dispatched++;
        }
      }

      const remainingSlots = this.concurrency - this.inFlight.size;
      if (!this.stopped && remainingSlots > 0 && dispatched === 0) {
        const entries = await this.readNewMessages(remainingSlots);
        for (const [id, fields] of entries) {
          if (this.stopped) break;
          this.dispatchEntry(id, fields, 1);
        }
      }
    }

    await Promise.allSettled(this.inFlight);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await Promise.allSettled(this.inFlight);
  }

  /**
   * Processes one batch (claimed stale entries first, then new entries). Useful in tests.
   */
  async processBatchOnce(): Promise<number> {
    await this.ensureConsumerGroup();
    const available = Math.max(1, this.concurrency - this.inFlight.size);
    const claimed = await this.claimStaleMessages(available);
    for (const item of claimed) {
      this.dispatchEntry(item.id, item.fields, item.deliveryCount);
    }

    const remaining = this.concurrency - this.inFlight.size;
    let total = claimed.length;
    if (remaining > 0) {
      const fresh = await this.readNewMessages(remaining, 0);
      for (const [id, fields] of fresh) {
        this.dispatchEntry(id, fields, 1);
      }
      total += fresh.length;
    }

    await Promise.allSettled(this.inFlight);
    return total;
  }

  private dispatchEntry(id: string, fields: string[], deliveryCount: number): void {
    const task = this.handleEntry(id, fields, deliveryCount)
      .catch((err) => {
        this.logger.error({ err, streamId: id }, 'unhandled error processing media stream entry');
      })
      .finally(() => {
        this.inFlight.delete(task);
      });
    this.inFlight.add(task);
  }

  private async readNewMessages(count: number, blockMs = this.blockMs): Promise<StreamEntry[]> {
    if (this.stopped) return [];
    const args: Array<string | number> = [
      'GROUP',
      this.groupName,
      this.consumerName,
      'COUNT',
      count,
    ];
    if (blockMs > 0) {
      args.push('BLOCK', blockMs);
    }
    args.push('STREAMS', this.streamKey, '>');

    const reply = (await (this.redis as any).xreadgroup(...args)) as
      | Array<[string, StreamEntry[]]>
      | null;
    if (!reply || reply.length === 0) return [];
    return reply[0]?.[1] ?? [];
  }

  private async claimStaleMessages(
    count: number,
  ): Promise<Array<{ id: string; fields: string[]; deliveryCount: number }>> {
    const reply = (await (this.redis as any).xautoclaim(
      this.streamKey,
      this.groupName,
      this.consumerName,
      this.claimMinIdleMs,
      this.claimCursor,
      'COUNT',
      count,
    )) as [string, StreamEntry[], string[]?];

    this.claimCursor = reply?.[0] ?? '0-0';
    const entries = reply?.[1] ?? [];
    if (entries.length === 0) return [];

    const results: Array<{ id: string; fields: string[]; deliveryCount: number }> = [];
    for (const [id, fields] of entries) {
      if (!fields || fields.length === 0) {
        await this.redis.xack(this.streamKey, this.groupName, id);
        continue;
      }
      const pendingInfo = (await this.redis.xpending(
        this.streamKey,
        this.groupName,
        id,
        id,
        1,
      )) as Array<[string, string, number, number]>;
      const deliveryCount = pendingInfo?.[0]?.[3] ?? 1;
      results.push({ id, fields, deliveryCount });
    }
    return results;
  }

  private async handleEntry(
    entryId: string,
    fields: string[],
    deliveryCount: number,
  ): Promise<void> {
    const rawPayload = extractPayloadField(fields);
    if (!rawPayload) {
      await this.moveToDeadLetter(
        entryId,
        '',
        null,
        deliveryCount,
        'Missing payload field in stream message',
      );
      await this.redis.xack(this.streamKey, this.groupName, entryId);
      return;
    }

    const parsed = parseAndValidateMediaJob(rawPayload);
    if (!parsed.ok) {
      await this.moveToDeadLetter(
        entryId,
        rawPayload,
        null,
        deliveryCount,
        parsed.error,
      );
      await this.redis.xack(this.streamKey, this.groupName, entryId);
      return;
    }

    const job = parsed.job;
    const effectiveAttempt = Math.max(job.attempt, deliveryCount);

    // If a crashed worker already exhausted all 3 attempts in PEL, dead-letter immediately
    if (deliveryCount > this.maxAttempts) {
      await this.moveToDeadLetter(
        entryId,
        rawPayload,
        job.uploadId,
        effectiveAttempt,
        `Exceeded maximum ${this.maxAttempts} delivery attempts`,
      );
      await this.redis.xack(this.streamKey, this.groupName, entryId);
      return;
    }

    try {
      await executeMediaJob(job, this.deps, this.logger);
      await this.redis.xack(this.streamKey, this.groupName, entryId);
    } catch (err) {
      const errorMessage = (err as Error).message ?? String(err);

      if (err instanceof NonRetryableCallbackError || effectiveAttempt >= this.maxAttempts) {
        this.logger.error(
          { uploadId: job.uploadId, streamId: entryId, effectiveAttempt, err },
          'moving failed media job to media:dead',
        );
        await this.moveToDeadLetter(
          entryId,
          rawPayload,
          job.uploadId,
          effectiveAttempt,
          errorMessage,
        );
        await this.redis.xack(this.streamKey, this.groupName, entryId);
        return;
      }

      const nextJob = {
        ...job,
        attempt: effectiveAttempt + 1,
      };
      this.logger.warn(
        {
          uploadId: job.uploadId,
          streamId: entryId,
          attempt: effectiveAttempt,
          nextAttempt: nextJob.attempt,
          err,
        },
        'media job failed; re-enqueueing for retry',
      );
      await this.redis.xadd(this.streamKey, '*', 'payload', JSON.stringify(nextJob));
      await this.redis.xack(this.streamKey, this.groupName, entryId);
    }
  }

  private async moveToDeadLetter(
    sourceId: string,
    rawPayload: string,
    uploadId: string | null,
    attempts: number,
    error: string,
  ): Promise<void> {
    await this.redis.xadd(
      this.deadLetterStream,
      '*',
      'sourceId',
      sourceId,
      'uploadId',
      uploadId ?? '',
      'attempts',
      String(attempts),
      'error',
      error,
      'failedAt',
      new Date().toISOString(),
      'payload',
      rawPayload,
    );
  }
}
