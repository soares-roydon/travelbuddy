import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { FormatRegistry } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import {
  InternalMediaResultBodySchema,
  type InternalMediaResultBody,
} from '@travelbuddy/contracts';
import type { MediaJob } from './types.js';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

if (!FormatRegistry.Has('uuid')) {
  FormatRegistry.Set('uuid', (v) => UUID_REGEX.test(v));
}

const DEFAULT_JOB_SCHEMA_PATH = resolve(
  import.meta.dirname,
  '../../../../packages/contracts/media/job.schema.json',
);

const ajv = new Ajv2020.default({ allErrors: true, strict: false });
addFormats.default(ajv);

const rawJobSchema = JSON.parse(
  readFileSync(process.env.MEDIA_JOB_SCHEMA_PATH ?? DEFAULT_JOB_SCHEMA_PATH, 'utf-8'),
) as Record<string, unknown>;

const validateMediaJobFn = ajv.compile<MediaJob>(rawJobSchema);

export type MediaJobParseResult =
  | { ok: true; job: MediaJob }
  | { ok: false; error: string };

/**
 * Parses and validates a Redis Stream `media:jobs` payload against packages/contracts/media/job.schema.json.
 */
export function parseAndValidateMediaJob(rawPayload: string): MediaJobParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawPayload);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON payload: ${(err as Error).message}`,
    };
  }

  if (!validateMediaJobFn(parsed)) {
    const details = (validateMediaJobFn.errors ?? [])
      .map((e) => `${e.instancePath || '/'} ${e.message ?? 'invalid'}`)
      .join('; ');
    return {
      ok: false,
      error: `Job schema validation failed: ${details}`,
    };
  }

  return { ok: true, job: parsed };
}

/**
 * Validates outgoing callback payload against InternalMediaResultBodySchema from @travelbuddy/contracts.
 */
export function assertValidInternalMediaResultBody(
  body: InternalMediaResultBody,
): InternalMediaResultBody {
  if (!Value.Check(InternalMediaResultBodySchema, body)) {
    const errors = [...Value.Errors(InternalMediaResultBodySchema, body)]
      .map((e) => `${e.path}: ${e.message}`)
      .join('; ');
    throw new Error(`Invalid InternalMediaResultBody: ${errors}`);
  }
  if (
    body.status === 'ready' &&
    (body.width === undefined ||
      body.height === undefined ||
      !body.variants ||
      body.variants.length === 0 ||
      body.rejectionReason !== undefined)
  ) {
    throw new Error(
      'Invalid InternalMediaResultBody: ready result requires width, height, and variants without rejectionReason',
    );
  }
  if (body.status === 'rejected' && !body.rejectionReason) {
    throw new Error(
      'Invalid InternalMediaResultBody: rejected result requires rejectionReason',
    );
  }
  return body;
}
