import type {
  Coordinates,
  GenerateItineraryBody,
  Itinerary,
  ItineraryDraft,
  ItineraryInput,
  RouteLegSchema,
  RouteLegSummarySchema,
} from '@travelbuddy/contracts';
import type { Static } from '@sinclair/typebox';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { RoutingAdapter } from '../../plugins/routing.js';
import { AppError } from '../../shared/app-error.js';
import {
  DEFAULT_ROUTING_TIMEOUT_MS,
  routeWithFallback,
  type RouteResult,
} from '../../shared/routing-adapter.js';
import {
  evaluatePickMatch,
  resolveScoringWeights,
  type ScoreablePlace,
} from '../../shared/scorer.js';
import {
  addDaysIsoDate,
  buildItineraryDraft,
  DEFAULT_GOA_BOUNDS,
  isWithinBounds,
  planItineraryClusters,
  START_NODE_KEY,
  type MatrixLeg,
  type ServiceAreaBounds,
  type TravelTimeMatrix,
} from './engine/index.js';
import * as repo from './repo.js';
import type { ItinerarySummary, PatchItineraryBody, RoutesResponse } from './schemas.js';

type RouteLeg = Static<typeof RouteLegSchema>;
type RouteLegSummary = Static<typeof RouteLegSummarySchema>;

export const MAX_SAVED_ITINERARIES = 50;
const IDEMPOTENCY_TTL_SECONDS = 86_400; // 24 hours (§2.7)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ItinerariesServiceDeps {
  pg: pg.Pool;
  redis: Redis;
  routingAdapter: RoutingAdapter;
  cdnBaseUrl: string;
  bounds?: ServiceAreaBounds;
  routingTimeoutMs?: number;
}

export function resolveGoaBoundsFromEnv(): ServiceAreaBounds {
  const parseBound = (raw: string | undefined, fallback: number): number => {
    if (!raw) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) ? n : fallback;
  };
  return {
    west: parseBound(process.env.GOA_BOUNDS_WEST, DEFAULT_GOA_BOUNDS.west),
    south: parseBound(process.env.GOA_BOUNDS_SOUTH, DEFAULT_GOA_BOUNDS.south),
    east: parseBound(process.env.GOA_BOUNDS_EAST, DEFAULT_GOA_BOUNDS.east),
    north: parseBound(process.env.GOA_BOUNDS_NORTH, DEFAULT_GOA_BOUNDS.north),
  };
}

function parseIfMatchVersion(header: string | undefined): number {
  if (!header || header.trim().length === 0) {
    throw new AppError('precondition_required', 428, 'If-Match header is required');
  }
  const normalized = header.trim().replace(/^W\//i, '').replace(/^"(.*)"$/, '$1').trim();
  if (!/^[1-9]\d*$/.test(normalized)) {
    throw new AppError('validation_failed', 400, 'If-Match header must be a positive integer version');
  }
  return Number(normalized);
}

function encodeCursor(cursor: repo.ItineraryCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(raw: string): repo.ItineraryCursor {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
  } catch {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }
  const rec = parsed as Record<string, unknown>;
  if (typeof rec.createdAt !== 'string' || typeof rec.id !== 'string' || !UUID_RE.test(rec.id)) {
    throw new AppError('validation_failed', 400, 'Invalid pagination cursor');
  }
  return { createdAt: rec.createdAt, id: rec.id };
}

function validateDaySequence(input: ItineraryInput): string[] {
  const seen = new Set<number>();
  for (let i = 0; i < input.days.length; i++) {
    const dayNo = input.days[i]!.dayNo;
    if (seen.has(dayNo)) {
      throw new AppError('validation_failed', 400, `Duplicate dayNo ${dayNo} in days`);
    }
    seen.add(dayNo);
  }
  for (let expected = 1; expected <= input.days.length; expected++) {
    if (!seen.has(expected)) {
      throw new AppError('validation_failed', 400, `Days must be numbered sequentially 1..${input.days.length}`);
    }
  }
  return input.days.map((d) => addDaysIsoDate(input.startDate, d.dayNo - 1));
}

export class ItinerariesService {
  private readonly pg: pg.Pool;
  private readonly redis: Redis;
  private readonly routingAdapter: RoutingAdapter;
  private readonly cdnBaseUrl: string;
  private readonly bounds: ServiceAreaBounds;
  private readonly routingTimeoutMs: number;

  constructor(deps: ItinerariesServiceDeps) {
    this.pg = deps.pg;
    this.redis = deps.redis;
    this.routingAdapter = deps.routingAdapter;
    this.cdnBaseUrl = deps.cdnBaseUrl;
    this.bounds = deps.bounds ?? resolveGoaBoundsFromEnv();
    this.routingTimeoutMs = deps.routingTimeoutMs ?? DEFAULT_ROUTING_TIMEOUT_MS;
  }

  private async withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pg.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  private createRouteMemo(): (origin: Coordinates, dest: Coordinates) => Promise<RouteResult> {
    const cache = new Map<string, Promise<RouteResult>>();
    return (origin, dest) => {
      const key = `${origin.lat},${origin.lng}->${dest.lat},${dest.lng}`;
      let pending = cache.get(key);
      if (!pending) {
        pending = routeWithFallback(
          this.routingAdapter,
          origin,
          dest,
          this.routingTimeoutMs,
        );
        cache.set(key, pending);
      }
      return pending;
    };
  }

  private async hydrateItineraryRecord(
    db: repo.DbClient,
    record: repo.ItineraryRecord,
  ): Promise<Itinerary> {
    const allPlaceIds = record.days.flatMap((d) => d.stops.map((s) => s.placeId));
    const [placesMap, lookup, configRows] = await repo.queryAll(db, [
      () => repo.findPlacesMapByIds(db, allPlaceIds, this.cdnBaseUrl, false),
      () => repo.loadTaxonomyNamesForPicks(db, record.picks),
      () => repo.getScoringConfigRows(db),
    ]);

    const weights = resolveScoringWeights(configRows);
    const getRoute = this.createRouteMemo();

    const days = await Promise.all(
      record.days.map(async (day) => {
        const resolvedStops = day.stops.map((s) => ({
          stop: s,
          scoreable: placesMap.get(s.placeId) ?? null,
        }));

        const legs = await Promise.all(
          resolvedStops.map(async (entry, idx): Promise<RouteLegSummary | null> => {
            if (idx >= resolvedStops.length - 1) return null;
            const nextEntry = resolvedStops[idx + 1]!;
            if (!entry.scoreable || !nextEntry.scoreable) return null;
            const route = await getRoute(
              entry.scoreable.place.location,
              nextEntry.scoreable.place.location,
            );
            return {
              distanceM: route.distanceM,
              durationS: route.durationS,
              source: route.source,
            };
          }),
        );

        return {
          dayNo: day.dayNo,
          date: day.date,
          stops: resolvedStops.map((entry, idx) => {
            if (!entry.scoreable) {
              throw new AppError(
                'invalid_place',
                422,
                `Place ${entry.stop.placeId} is missing or inactive`,
              );
            }
            const match = evaluatePickMatch(
              entry.scoreable,
              record.picks,
              lookup,
              weights.group_only_interest_factor,
            );
            return {
              id: entry.stop.id,
              position: entry.stop.position,
              place: entry.scoreable.place,
              plannedMinutes: entry.stop.plannedMinutes,
              reason: match.reason,
              legToNext: legs[idx] ?? null,
            };
          }),
        };
      }),
    );

    return {
      id: record.id,
      version: record.version,
      title: record.title,
      start: record.start,
      startDate: record.startDate,
      radiusM: record.radiusM,
      picks: record.picks,
      days,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    };
  }

  private async validateInputPlaces(
    db: repo.DbClient,
    input: ItineraryInput,
  ): Promise<Map<string, ScoreablePlace>> {
    const placeIds = [...new Set(input.days.flatMap((d) => d.stops.map((s) => s.placeId)))];
    const placesMap = await repo.findPlacesMapByIds(db, placeIds, this.cdnBaseUrl, true);
    for (const placeId of placeIds) {
      if (!placesMap.has(placeId)) {
        throw new AppError('invalid_place', 422, `Place ${placeId} is missing or inactive`);
      }
    }
    return placesMap;
  }

  /**
   * Generates an unsaved personalized itinerary draft (FR-026..040, FR-100..103, NFR-014).
   */
  async generate(body: GenerateItineraryBody): Promise<ItineraryDraft> {
    if (!isWithinBounds(body.start, this.bounds)) {
      throw new AppError(
        'outside_service_area',
        422,
        'Start coordinates are outside the Goa service area',
      );
    }

    const [lookup, configRows] = await Promise.all([
      repo.validatePicksAndLoadNames(this.pg, body.picks),
      repo.getScoringConfigRows(this.pg),
    ]);

    const weights = resolveScoringWeights(configRows);
    const groupIds = [...new Set(body.picks.map((p) => p.groupId))];
    const { candidates, openingHoursByPlaceId, vMax } = await repo.findCandidatePlaces(
      this.pg,
      body.start,
      body.radiusM,
      groupIds,
      this.cdnBaseUrl,
    );

    if (candidates.length === 0) {
      throw new AppError(
        'no_candidates',
        422,
        'No active places match the selected picks within the search radius',
      );
    }

    const engineInput = {
      request: body,
      candidates,
      weights,
      vMax,
      lookup,
      openingHoursByPlaceId,
    };

    const { clusters, selectionWarnings } = planItineraryClusters(engineInput);
    if (clusters.length === 0) {
      throw new AppError(
        'no_candidates',
        422,
        'No eligible places match the selected interests within the search radius',
      );
    }

    const getRoute = this.createRouteMemo();
    const matricesByDayNo = new Map<number, TravelTimeMatrix>();
    let anyEstimated = false;

    for (const cluster of clusters) {
      const nodes: Array<{ key: string; coords: Coordinates }> = [
        { key: START_NODE_KEY, coords: body.start },
        ...cluster.stops.map((s) => ({
          key: s.candidate.place.id,
          coords: s.candidate.place.location,
        })),
      ];

      const legMap = new Map<string, MatrixLeg>();
      const pairTasks: Array<Promise<void>> = [];

      for (let i = 0; i < nodes.length; i++) {
        for (let j = 0; j < nodes.length; j++) {
          if (i === j) continue;
          const from = nodes[i]!;
          const to = nodes[j]!;
          // Only start -> stop and stop -> stop are needed for open-tour ordering
          if (to.key === START_NODE_KEY) continue;

          pairTasks.push(
            getRoute(from.coords, to.coords).then((res) => {
              if (res.source === 'estimated') {
                anyEstimated = true;
              }
              legMap.set(`${from.key}->${to.key}`, {
                distanceM: res.distanceM,
                durationS: res.durationS,
                source: res.source,
              });
            }),
          );
        }
      }

      await Promise.all(pairTasks);

      matricesByDayNo.set(cluster.dayNo, {
        getLeg(fromKey: string, toKey: string): MatrixLeg {
          if (fromKey === toKey) {
            return { distanceM: 0, durationS: 0, source: 'road' };
          }
          return (
            legMap.get(`${fromKey}->${toKey}`) ?? {
              distanceM: 0,
              durationS: 0,
              source: 'estimated',
            }
          );
        },
      });
    }

    return buildItineraryDraft(
      engineInput,
      clusters,
      matricesByDayNo,
      selectionWarnings,
      anyEstimated,
    );
  }

  /**
   * Saves a new itinerary for the authenticated user (FR-041, FR-042, FR-102, §2.7).
   */
  async create(
    userId: string,
    input: ItineraryInput,
    idempotencyKey?: string,
  ): Promise<Itinerary> {
    const cacheKey = idempotencyKey
      ? `idem:itineraries:create:${userId}:${idempotencyKey}`
      : null;

    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as Itinerary;
      }
    }

    const dayDates = validateDaySequence(input);

    const created = await this.withTransaction(async (client) => {
      await repo.validatePicksAndLoadNames(client, input.picks);
      await this.validateInputPlaces(client, input);

      await repo.lockUserForItineraryWrite(client, userId);
      const count = await repo.countUserItineraries(client, userId);
      if (count >= MAX_SAVED_ITINERARIES) {
        throw new AppError(
          'itinerary_limit_reached',
          409,
          `Maximum of ${MAX_SAVED_ITINERARIES} saved itineraries reached`,
        );
      }

      const itineraryId = await repo.insertItinerary(client, userId, input, dayDates);
      const record = await repo.findItineraryRecordById(client, itineraryId, userId);
      if (!record) {
        throw new AppError('internal_error', 500, 'Failed to load created itinerary');
      }
      return this.hydrateItineraryRecord(client, record);
    });

    if (cacheKey) {
      await this.redis.set(cacheKey, JSON.stringify(created), 'EX', IDEMPOTENCY_TTL_SECONDS);
    }

    return created;
  }

  /**
   * Lists the caller's saved itineraries newest first with cursor pagination (FR-043).
   */
  async list(
    userId: string,
    query: { limit?: number; cursor?: string },
  ): Promise<{ items: ItinerarySummary[]; nextCursor: string | null }> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;

    const rows = await repo.listItineraries(this.pg, userId, limit, cursor);
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const items: ItinerarySummary[] = pageRows.map((r) => ({
      id: r.id,
      title: r.title,
      startDate: r.startDate,
      dayCount: r.dayCount,
      stopCount: r.stopCount,
      updatedAt: r.updatedAt,
    }));

    const last = pageRows.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor({ createdAt: last.cursorTs, id: last.id }) : null;

    return { items, nextCursor };
  }

  /**
   * Loads a single saved itinerary owned by `userId` (FR-043, AC-020).
   */
  async getById(userId: string, itineraryId: string): Promise<Itinerary> {
    const record = await repo.findItineraryRecordById(this.pg, itineraryId, userId);
    if (!record) {
      throw new AppError('not_found', 404, 'Itinerary not found');
    }
    return this.hydrateItineraryRecord(this.pg, record);
  }

  /**
   * Full replacement of a saved itinerary with optimistic concurrency via `If-Match` (FR-044..048, §2.7).
   */
  async replace(
    userId: string,
    itineraryId: string,
    ifMatchHeader: string | undefined,
    input: ItineraryInput,
  ): Promise<Itinerary> {
    const expectedVersion = parseIfMatchVersion(ifMatchHeader);
    const dayDates = validateDaySequence(input);

    return this.withTransaction(async (client) => {
      const existing = await repo.findItineraryRecordById(client, itineraryId, userId, true);
      if (!existing) {
        throw new AppError('not_found', 404, 'Itinerary not found');
      }

      if (existing.version !== expectedVersion) {
        const latest = await this.hydrateItineraryRecord(client, existing);
        throw new AppError(
          'version_conflict',
          409,
          `Expected version ${expectedVersion}, but current version is ${existing.version}`,
          { latest },
        );
      }

      await repo.validatePicksAndLoadNames(client, input.picks);
      await this.validateInputPlaces(client, input);

      await repo.replaceItinerary(client, itineraryId, userId, input, dayDates);
      const updated = await repo.findItineraryRecordById(client, itineraryId, userId);
      if (!updated) {
        throw new AppError('internal_error', 500, 'Failed to load updated itinerary');
      }
      return this.hydrateItineraryRecord(client, updated);
    });
  }

  /**
   * Patches the itinerary title without incrementing `version` (API spec §4.4).
   */
  async patchTitle(
    userId: string,
    itineraryId: string,
    body: PatchItineraryBody,
  ): Promise<Itinerary> {
    const titleProvided = 'title' in body && body.title !== undefined;
    const updated = await repo.updateItineraryTitle(
      this.pg,
      itineraryId,
      userId,
      titleProvided,
      body.title ?? null,
    );
    if (!updated) {
      throw new AppError('not_found', 404, 'Itinerary not found');
    }

    const record = await repo.findItineraryRecordById(this.pg, itineraryId, userId);
    if (!record) {
      throw new AppError('not_found', 404, 'Itinerary not found');
    }
    return this.hydrateItineraryRecord(this.pg, record);
  }

  /**
   * Deletes an itinerary owned by `userId` unless referenced by an active live trip (FR-049).
   */
  async remove(userId: string, itineraryId: string): Promise<void> {
    await this.withTransaction(async (client) => {
      const existing = await repo.findItineraryRecordById(client, itineraryId, userId, true);
      if (!existing) {
        throw new AppError('not_found', 404, 'Itinerary not found');
      }

      const active = await repo.hasActiveLiveTrip(client, itineraryId);
      if (active) {
        throw new AppError(
          'itinerary_in_active_trip',
          409,
          'Cannot delete an itinerary that is in an active live trip',
        );
      }

      await repo.deleteEndedLiveTripsForItinerary(client, itineraryId);
      await repo.deleteItinerary(client, itineraryId, userId);
    });
  }

  /**
   * Computes per-day route legs with geometry for an owned itinerary (FR-050, FR-051, NFR-014).
   */
  async getRoutes(userId: string, itineraryId: string): Promise<RoutesResponse> {
    const record = await repo.findItineraryRecordById(this.pg, itineraryId, userId);
    if (!record) {
      throw new AppError('not_found', 404, 'Itinerary not found');
    }

    const allPlaceIds = record.days.flatMap((d) => d.stops.map((s) => s.placeId));
    const placesMap = await repo.findPlacesMapByIds(this.pg, allPlaceIds, this.cdnBaseUrl, false);
    const getRoute = this.createRouteMemo();

    const days = await Promise.all(
      record.days.map(async (day) => {
        const legPromises: Array<Promise<RouteLeg>> = [];
        for (let i = 0; i < day.stops.length - 1; i++) {
          const fromId = day.stops[i]!.placeId;
          const toId = day.stops[i + 1]!.placeId;
          const fromPlace = placesMap.get(fromId);
          const toPlace = placesMap.get(toId);
          if (!fromPlace || !toPlace) {
            throw new AppError(
              'invalid_place',
              422,
              `Place ${!fromPlace ? fromId : toId} is missing or inactive`,
            );
          }
          legPromises.push(
            getRoute(fromPlace.place.location, toPlace.place.location).then((res) => ({
              fromPlaceId: fromId,
              toPlaceId: toId,
              distanceM: res.distanceM,
              durationS: res.durationS,
              source: res.source,
              geometry: res.geometry,
            })),
          );
        }

        const legs = await Promise.all(legPromises);
        return {
          dayNo: day.dayNo,
          legs,
        };
      }),
    );

    return { days };
  }
}
