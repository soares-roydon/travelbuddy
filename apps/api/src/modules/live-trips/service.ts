import { createHash, randomBytes } from 'node:crypto';
import type { LiveTrip } from '@travelbuddy/contracts';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import type { RoutingAdapter } from '../../plugins/routing.js';
import { AppError } from '../../shared/app-error.js';
import { haversineDistanceM } from './detector.js';
import type { TripEventsHub } from './events.js';
import * as repo from './repo.js';
import type {
  ListLiveTripsQuery,
  LiveTripSummary,
  MarkStopBody,
  RouteLeg,
  StartLiveTripBody,
} from './schemas.js';
import { applyStopTransition } from './state-machine.js';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const WS_TICKET_TTL_SECONDS = 30;
const ROUTING_TIMEOUT_MS = 2_000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LiveTripsServiceDeps {
  pg: pg.Pool;
  redis: Redis;
  routingAdapter: RoutingAdapter;
  eventsHub: TripEventsHub;
  cdnBaseUrl: string;
}

export interface WsTicketPayload {
  userId: string;
  tripId: string;
}

function encodeCursor(payload: repo.LiveTripListCursor): string {
  return Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
}

function decodeCursor(raw: string): repo.LiveTripListCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf-8')) as Record<
      string,
      unknown
    >;
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof parsed.startedAt === 'string' &&
      typeof parsed.id === 'string' &&
      UUID_RE.test(parsed.id) &&
      !Number.isNaN(Date.parse(parsed.startedAt))
    ) {
      return { startedAt: parsed.startedAt, id: parsed.id };
    }
  } catch {
    // fall through to validation error
  }
  throw new AppError('validation_failed', 400, 'Invalid pagination cursor', {
    errors: [{ path: '/cursor', message: 'Invalid pagination cursor' }],
  });
}

export function hashWsTicket(ticket: string): string {
  return createHash('sha256').update(ticket).digest('hex');
}

export function wsTicketRedisKey(ticketHash: string): string {
  return `ws_ticket:${ticketHash}`;
}

function isUniqueViolation(err: unknown, constraintName?: string): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const pgErr = err as { code?: string; constraint?: string };
  if (pgErr.code !== '23505') return false;
  if (constraintName && pgErr.constraint && pgErr.constraint !== constraintName) {
    return false;
  }
  return true;
}

function estimateLeg(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
): { distanceM: number; durationS: number; source: 'estimated'; geometry: null } {
  const straightM = haversineDistanceM(origin, destination);
  const detourM = straightM * 1.4;
  return {
    distanceM: detourM,
    durationS: detourM / 8.33,
    source: 'estimated',
    geometry: null,
  };
}

async function computeRouteLegWithFallback(
  routingAdapter: RoutingAdapter,
  fromPlaceId: string,
  toPlaceId: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
): Promise<RouteLeg> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      routingAdapter.directions(origin, destination),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Routing timeout')), ROUTING_TIMEOUT_MS);
      }),
    ]);
    return {
      fromPlaceId,
      toPlaceId,
      distanceM: res.distanceM,
      durationS: res.durationS,
      source: res.source,
      geometry: res.geometry,
    };
  } catch {
    const fallback = estimateLeg(origin, destination);
    return {
      fromPlaceId,
      toPlaceId,
      ...fallback,
    };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class LiveTripsService {
  private readonly pg: pg.Pool;
  private readonly redis: Redis;
  private readonly routingAdapter: RoutingAdapter;
  private readonly eventsHub: TripEventsHub;
  private readonly cdnBaseUrl: string;

  constructor(deps: LiveTripsServiceDeps) {
    this.pg = deps.pg;
    this.redis = deps.redis;
    this.routingAdapter = deps.routingAdapter;
    this.eventsHub = deps.eventsHub;
    this.cdnBaseUrl = deps.cdnBaseUrl;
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

  /**
   * Starts a new live trip for an owned itinerary day (FR-061, AC-011).
   */
  async startTrip(
    userId: string,
    body: StartLiveTripBody,
    idempotencyKey?: string,
  ): Promise<LiveTrip> {
    const cacheKey = idempotencyKey
      ? `idem:live-trips:start:${userId}:${idempotencyKey}`
      : null;

    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as LiveTrip;
      }
    }

    const dayNo = body.dayNo ?? 1;

    let trip: LiveTrip;
    try {
      trip = await this.withTransaction(async (client) => {
        const activeTripId = await repo.findActiveTripIdByUser(client, userId);
        if (activeTripId) {
          throw new AppError(
            'trip_already_active',
            409,
            'User already has an active live trip',
            { activeTripId },
          );
        }

        const itinerary = await repo.findItineraryForStart(client, userId, body.itineraryId);
        if (!itinerary) {
          throw new AppError('not_found', 404, 'Itinerary not found');
        }

        const day = await repo.findItineraryDayStops(client, body.itineraryId, dayNo);
        if (!day) {
          throw new AppError('invalid_day', 422, `Day ${dayNo} not found in itinerary`);
        }

        const tripRow = await repo.insertLiveTripWithStops(client, {
          userId,
          itineraryId: body.itineraryId,
          dayNo,
          placeIds: day.placeIds,
        });

        const hydrated = await repo.hydrateLiveTrip(client, tripRow, this.cdnBaseUrl);
        return hydrated.trip;
      });
    } catch (err) {
      if (isUniqueViolation(err, 'live_trips_active_user_uniq')) {
        const activeTripId = await repo.findActiveTripIdByUser(this.pg, userId);
        throw new AppError(
          'trip_already_active',
          409,
          'User already has an active live trip',
          activeTripId ? { activeTripId } : undefined,
        );
      }
      throw err;
    }

    if (cacheKey) {
      await this.redis.set(cacheKey, JSON.stringify(trip), 'EX', IDEMPOTENCY_TTL_SECONDS);
    }

    return trip;
  }

  /**
   * Returns the caller's currently active live trip or 404 not_found (FR-064, FR-065).
   */
  async getActiveTrip(userId: string): Promise<LiveTrip> {
    const tripRow = await repo.findActiveTripRowByUser(this.pg, userId);
    if (!tripRow) {
      throw new AppError('not_found', 404, 'No active live trip found');
    }
    const hydrated = await repo.hydrateLiveTrip(this.pg, tripRow, this.cdnBaseUrl);
    return hydrated.trip;
  }

  /**
   * Lists the caller's live trip history with cursor pagination, containing statuses and visit
   * times/counts only, never locations (FR-072).
   */
  async listTrips(
    userId: string,
    query: ListLiveTripsQuery,
  ): Promise<{ items: LiveTripSummary[]; nextCursor: string | null }> {
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await repo.listUserTripSummaries(this.pg, userId, limit, cursor);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;

    const items: LiveTripSummary[] = pageRows.map(({ cursorTs: _cursorTs, ...summary }) => summary);
    const last = pageRows.at(-1);
    const nextCursor =
      hasMore && last ? encodeCursor({ startedAt: last.cursorTs, id: last.id }) : null;

    return { items, nextCursor };
  }

  /**
   * Returns a single live trip owned by the caller (FR-064, FR-065, FR-072).
   */
  async getTripById(userId: string, tripId: string): Promise<LiveTrip> {
    const tripRow = await repo.findTripById(this.pg, userId, tripId);
    if (!tripRow) {
      throw new AppError('not_found', 404, 'Live trip not found');
    }
    const hydrated = await repo.hydrateLiveTrip(this.pg, tripRow, this.cdnBaseUrl);
    return hydrated.trip;
  }

  /**
   * Loads an active live trip with per-stop arrival radius metadata for WebSocket sessions.
   */
  async getTripWithArrivalMeta(
    userId: string,
    tripId: string,
  ): Promise<{ trip: LiveTrip; arrivalRadiusByStopId: Map<string, number | null> } | null> {
    const tripRow = await repo.findTripById(this.pg, userId, tripId);
    if (!tripRow) return null;
    return repo.hydrateLiveTrip(this.pg, tripRow, this.cdnBaseUrl);
  }

  /**
   * Issues a single-use 30s WebSocket authentication ticket stored in Redis (FR-096, API §4.6, §5.1).
   */
  async createWsTicket(
    userId: string,
    tripId: string,
  ): Promise<{ ticket: string; expiresInS: 30; wsPath: string }> {
    const tripRow = await repo.findTripById(this.pg, userId, tripId);
    if (!tripRow) {
      throw new AppError('not_found', 404, 'Live trip not found');
    }
    if (tripRow.status !== 'active') {
      throw new AppError('trip_not_active', 409, 'Live trip has ended');
    }

    const ticket = randomBytes(32).toString('base64url');
    const hash = hashWsTicket(ticket);
    const payload: WsTicketPayload = { userId, tripId };
    await this.redis.set(
      wsTicketRedisKey(hash),
      JSON.stringify(payload),
      'EX',
      WS_TICKET_TTL_SECONDS,
    );

    return {
      ticket,
      expiresInS: 30,
      wsPath: `/v1/live-trips/${tripId}/ws`,
    };
  }

  /**
   * Atomically consumes a single-use WebSocket ticket via Redis GETDEL (API §5.1).
   */
  async consumeWsTicket(ticket: string): Promise<WsTicketPayload | null> {
    const hash = hashWsTicket(ticket);
    const raw = await this.redis.getdel(wsTicketRedisKey(hash));
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as Partial<WsTicketPayload>;
      if (typeof parsed.userId === 'string' && typeof parsed.tripId === 'string') {
        return { userId: parsed.userId, tripId: parsed.tripId };
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Manually updates a stop's status (`visited`, `skipped`, `upcoming`) with optimistic concurrency
   * (`expectedVersion`) and idempotency support. Shared by REST PATCH and WS `stop.mark` (FR-069, FR-070, AC-013, AC-023).
   */
  async markStop(
    userId: string,
    tripId: string,
    stopId: string,
    body: MarkStopBody,
    idempotencyKey?: string,
  ): Promise<LiveTrip> {
    const cacheKey = idempotencyKey
      ? `idem:live-trips:mark:${userId}:${tripId}:${stopId}:${idempotencyKey}`
      : null;

    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as LiveTrip;
      }
    }

    const nowIso = new Date().toISOString();
    const trip = await this.withTransaction(async (client) => {
      const tripRow = await repo.findTripForUpdate(client, userId, tripId);
      if (!tripRow) {
        throw new AppError('not_found', 404, 'Live trip not found');
      }
      if (tripRow.status !== 'active') {
        throw new AppError('trip_not_active', 409, 'Live trip has ended');
      }
      if (tripRow.version !== body.expectedVersion) {
        const { trip: latest } = await repo.hydrateLiveTrip(client, tripRow, this.cdnBaseUrl);
        throw new AppError(
          'version_conflict',
          409,
          `Expected version ${body.expectedVersion}, current version is ${tripRow.version}`,
          { latest },
        );
      }

      const stopRows = await repo.findTripStopRows(client, tripId, true);
      const normalized = applyStopTransition(
        stopRows.map(repo.toStopState),
        stopId,
        body.status,
        'manual',
        nowIso,
      );

      const updatedTripRow = await repo.syncTripAndStops(
        client,
        tripId,
        normalized,
        tripRow.version + 1,
      );
      const hydrated = await repo.hydrateLiveTrip(client, updatedTripRow, this.cdnBaseUrl);
      return hydrated.trip;
    });

    if (cacheKey) {
      await this.redis.set(cacheKey, JSON.stringify(trip), 'EX', IDEMPOTENCY_TTL_SECONDS);
    }

    await this.eventsHub.publishTripState(trip);
    return trip;
  }

  /**
   * Automatically marks the current stop visited when arrival detector conditions are met (FR-066..068, AC-012).
   * Returns null if the stop is no longer `current` or the trip is no longer `active`.
   */
  async autoMarkStopVisited(
    userId: string,
    tripId: string,
    stopId: string,
    visitedAtIso: string,
  ): Promise<{ trip: LiveTrip; arrivalRadiusByStopId: Map<string, number | null> } | null> {
    return this.withTransaction(async (client) => {
      const tripRow = await repo.findTripForUpdate(client, userId, tripId);
      if (!tripRow || tripRow.status !== 'active') {
        return null;
      }

      const stopRows = await repo.findTripStopRows(client, tripId, true);
      const target = stopRows.find((s) => s.id === stopId);
      if (!target || target.status !== 'current') {
        return null;
      }

      const normalized = applyStopTransition(
        stopRows.map(repo.toStopState),
        stopId,
        'visited',
        'auto',
        visitedAtIso,
      );

      const updatedTripRow = await repo.syncTripAndStops(
        client,
        tripId,
        normalized,
        tripRow.version + 1,
      );
      return repo.hydrateLiveTrip(client, updatedTripRow, this.cdnBaseUrl);
    });
  }

  /**
   * Computes route legs between remaining unresolved (`current` and `upcoming`) stops,
   * falling back to straight-line estimated legs on routing adapter error or 2s timeout (FR-082, NFR-014).
   */
  async getTripRoutes(userId: string, tripId: string): Promise<{ legs: RouteLeg[] }> {
    const trip = await this.getTripById(userId, tripId);
    const remaining = trip.stops.filter(
      (s) => s.status === 'current' || s.status === 'upcoming',
    );

    if (remaining.length < 2) {
      return { legs: [] };
    }

    const legs = await Promise.all(
      remaining.slice(0, -1).map((fromStop, i) => {
        const toStop = remaining[i + 1]!;
        return computeRouteLegWithFallback(
          this.routingAdapter,
          fromStop.placeId,
          toStop.placeId,
          fromStop.place.location,
          toStop.place.location,
        );
      }),
    );

    return { legs };
  }

  /**
   * Idempotently ends a live trip, closes any active WebSocket session, and clears transient state (FR-071, FR-097).
   */
  async endTrip(userId: string, tripId: string): Promise<LiveTrip> {
    const { trip, newlyEnded } = await this.withTransaction(async (client) => {
      const tripRow = await repo.findTripForUpdate(client, userId, tripId);
      if (!tripRow) {
        throw new AppError('not_found', 404, 'Live trip not found');
      }

      if (tripRow.status === 'ended') {
        const hydrated = await repo.hydrateLiveTrip(client, tripRow, this.cdnBaseUrl);
        return { trip: hydrated.trip, newlyEnded: false };
      }

      const endedRow = await repo.markTripEndedRow(client, tripId, tripRow.version + 1);
      const hydrated = await repo.hydrateLiveTrip(client, endedRow, this.cdnBaseUrl);
      return { trip: hydrated.trip, newlyEnded: true };
    });

    if (newlyEnded) {
      await this.eventsHub.publishTripEnded(trip);
    }

    return trip;
  }

  /**
   * Deletes an ended live trip record (OI-015, API §4.6). Rejects active trips with 409 `trip_still_active`.
   */
  async deleteTrip(userId: string, tripId: string): Promise<void> {
    const tripRow = await repo.findTripById(this.pg, userId, tripId);
    if (!tripRow) {
      throw new AppError('not_found', 404, 'Live trip not found');
    }
    if (tripRow.status === 'active') {
      throw new AppError('trip_still_active', 409, 'Cannot delete an active live trip');
    }
    await repo.deleteTripById(this.pg, userId, tripId);
  }
}
