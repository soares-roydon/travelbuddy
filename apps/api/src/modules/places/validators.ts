import { createHash } from 'node:crypto';
import type { Coordinates } from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';

export interface BBox {
  west: number;
  south: number;
  east: number;
  north: number;
}

export type PlacesSortMode = 'near' | 'q' | 'name';

export type PlacesCursor =
  | { mode: 'near'; d: number; id: string }
  | { mode: 'q'; r: number; n: string; id: string }
  | { mode: 'name'; n: string; id: string };

const MAX_BBOX_SPAN_DEG = 10;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseStrictNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : null;
}

/** Parses `lat,lng` query parameter or throws 400 `validation_failed`. */
export function parseNear(raw: string): Coordinates {
  const parts = raw.split(',');
  if (parts.length !== 2) {
    throw new AppError('validation_failed', 400, 'Invalid near parameter; expected lat,lng');
  }

  const lat = parseStrictNumber(parts[0]!);
  const lng = parseStrictNumber(parts[1]!);
  if (lat === null || lng === null || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    throw new AppError('validation_failed', 400, 'Invalid near coordinates; expected lat (-90..90),lng (-180..180)');
  }

  return { lat, lng };
}

/** Parses `west,south,east,north` bbox or throws 400 `invalid_bbox`. */
export function parseBbox(raw: string): BBox {
  const parts = raw.split(',');
  if (parts.length !== 4) {
    throw new AppError('invalid_bbox', 400, 'Invalid bbox; expected west,south,east,north');
  }

  const west = parseStrictNumber(parts[0]!);
  const south = parseStrictNumber(parts[1]!);
  const east = parseStrictNumber(parts[2]!);
  const north = parseStrictNumber(parts[3]!);

  if (
    west === null ||
    south === null ||
    east === null ||
    north === null ||
    west < -180 ||
    east > 180 ||
    south < -90 ||
    north > 90 ||
    west >= east ||
    south >= north
  ) {
    throw new AppError('invalid_bbox', 400, 'Malformed bounding box coordinates');
  }

  if (east - west > MAX_BBOX_SPAN_DEG || north - south > MAX_BBOX_SPAN_DEG) {
    throw new AppError(
      'invalid_bbox',
      400,
      `Bounding box span exceeds maximum ${MAX_BBOX_SPAN_DEG}x${MAX_BBOX_SPAN_DEG} degrees`,
    );
  }

  return { west, south, east, north };
}

/** Encodes a keyset pagination cursor as an opaque base64url string. */
export function encodePlacesCursor(cursor: PlacesCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

/** Decodes and validates a keyset pagination cursor against the active sort mode. */
export function decodePlacesCursor(raw: string, expectedMode: PlacesSortMode): PlacesCursor {
  let parsed: unknown;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    parsed = JSON.parse(json);
  } catch {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }

  const rec = parsed as Record<string, unknown>;
  if (rec.mode !== expectedMode || typeof rec.id !== 'string' || !UUID_RE.test(rec.id)) {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }

  if (expectedMode === 'near') {
    if (typeof rec.d !== 'number' || !Number.isFinite(rec.d) || rec.d < 0) {
      throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
    }
    return { mode: 'near', d: rec.d, id: rec.id };
  }

  if (expectedMode === 'q') {
    if (typeof rec.r !== 'number' || !Number.isInteger(rec.r) || typeof rec.n !== 'string') {
      throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
    }
    return { mode: 'q', r: rec.r, n: rec.n, id: rec.id };
  }

  if (typeof rec.n !== 'string') {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }
  return { mode: 'name', n: rec.n, id: rec.id };
}

/** Escapes SQL LIKE/ILIKE wildcard characters (`\`, `%`, `_`). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Computes a deterministic strong ETag for a JSON-serializable payload. */
export function computeEtag(payload: unknown): string {
  const hash = createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('base64url')
    .slice(0, 24);
  return `"${hash}"`;
}

/** Checks whether an `If-None-Match` header matches the current ETag. */
export function matchesIfNoneMatch(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === '*') return true;
  return trimmed
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .includes(etag);
}
