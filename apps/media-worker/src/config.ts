import { hostname } from 'node:os';
import {
  DEFAULT_CLAIM_MIN_IDLE_MS,
  DEFAULT_WORKER_CONCURRENCY,
} from './worker/stream-consumer.js';

export interface WorkerConfig {
  redisUrl: string;
  apiBaseUrl: string;
  mediaServiceToken: string;
  s3Endpoint: string;
  s3AccessKey: string;
  s3SecretKey: string;
  s3Region: string;
  consumerName: string;
  workerConcurrency: number;
  claimMinIdleMs: number;
  logLevel: string;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return {
    redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',
    apiBaseUrl: env.API_BASE_URL ?? 'http://localhost:3001',
    mediaServiceToken: env.MEDIA_SERVICE_TOKEN ?? 'dev-media-service-token-32chars',
    s3Endpoint: env.S3_ENDPOINT ?? 'http://localhost:9000',
    s3AccessKey: env.S3_ACCESS_KEY ?? 'tbadmin',
    s3SecretKey: env.S3_SECRET_KEY ?? 'tbpassword',
    s3Region: env.S3_REGION ?? 'us-east-1',
    consumerName: env.CONSUMER_NAME ?? `media-worker-${hostname()}-${process.pid}`,
    workerConcurrency: parsePositiveInt(env.WORKER_CONCURRENCY, DEFAULT_WORKER_CONCURRENCY),
    claimMinIdleMs: parsePositiveInt(env.CLAIM_MIN_IDLE_MS, DEFAULT_CLAIM_MIN_IDLE_MS),
    logLevel: env.LOG_LEVEL ?? 'info',
  };
}
