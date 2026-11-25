import type pg from 'pg';
import type { Static } from '@sinclair/typebox';
import type {
  Place,
  PlaceMarkerSchema,
  PlaceSummary,
  Taxonomy,
} from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';
import * as repo from './repo.js';
import {
  computeEtag,
  decodePlacesCursor,
  encodePlacesCursor,
  parseBbox,
  parseNear,
  type PlacesSortMode,
} from './validators.js';

type PlaceMarker = Static<typeof PlaceMarkerSchema>;
export type PlacesPage = { items: PlaceSummary[]; nextCursor: string | null };

export interface ListPlacesInput {
  q?: string;
  near?: string;
  radiusM?: number;
  bbox?: string;
  groupId?: string | string[];
  interestId?: string | string[];
  limit?: number;
  cursor?: string;
}

export interface ListMarkersInput {
  bbox: string;
  groupId?: string | string[];
  limit?: number;
}

function normalizeUuidArray(value?: string | string[]): string[] | undefined {
  if (!value) return undefined;
  const arr = Array.isArray(value) ? value : [value];
  const deduped = [...new Set(arr)];
  return deduped.length > 0 ? deduped : undefined;
}

/** Returns the full taxonomy along with its computed ETag. */
export async function getTaxonomy(pool: pg.Pool): Promise<{ data: Taxonomy; etag: string }> {
  const data = await repo.getTaxonomy(pool);
  return { data, etag: computeEtag(data) };
}

/** Validates filters, executes place discovery query, and builds opaque cursor. */
export async function listPlaces(
  pool: pg.Pool,
  cdnBaseUrl: string,
  input: ListPlacesInput,
): Promise<PlacesPage> {
  if (input.radiusM !== undefined && !input.near) {
    throw new AppError('validation_failed', 400, 'radiusM requires near parameter');
  }

  const near = input.near !== undefined ? parseNear(input.near) : undefined;
  const bbox = input.bbox !== undefined ? parseBbox(input.bbox) : undefined;
  const trimmedQ = input.q !== undefined ? input.q.trim() : undefined;
  const q = trimmedQ && trimmedQ.length > 0 ? trimmedQ : undefined;
  const groupIds = normalizeUuidArray(input.groupId);
  const interestIds = normalizeUuidArray(input.interestId);
  const limit = input.limit ?? 20;

  const sortMode: PlacesSortMode = near ? 'near' : q ? 'q' : 'name';
  const cursor = input.cursor !== undefined ? decodePlacesCursor(input.cursor, sortMode) : undefined;

  const result = await repo.findPlaces(
    pool,
    {
      q,
      near,
      radiusM: input.radiusM,
      bbox,
      groupIds,
      interestIds,
      limit,
      sortMode,
      cursor,
    },
    cdnBaseUrl,
  );

  const nextCursor =
    result.hasMore && result.lastSortMeta ? encodePlacesCursor(result.lastSortMeta) : null;

  return {
    items: result.items,
    nextCursor,
  };
}

/** Validates bbox and returns lightweight map markers for active places. */
export async function listPlaceMarkers(
  pool: pg.Pool,
  input: ListMarkersInput,
): Promise<{ items: PlaceMarker[] }> {
  const bbox = parseBbox(input.bbox);
  const groupIds = normalizeUuidArray(input.groupId);
  const limit = input.limit ?? 300;

  const items = await repo.findPlaceMarkers(pool, { bbox, groupIds, limit });
  return { items };
}

/** Loads a single active place or throws 404 `not_found`. */
export async function getPlaceById(
  pool: pg.Pool,
  cdnBaseUrl: string,
  placeId: string,
): Promise<{ data: Place; etag: string }> {
  const data = await repo.findPlaceById(pool, placeId, cdnBaseUrl);
  if (!data) {
    throw new AppError('not_found', 404, 'Place not found');
  }
  return { data, etag: computeEtag(data) };
}
