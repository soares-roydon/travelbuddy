import { randomUUID } from 'node:crypto';
import type { AlternativeResult, Coordinates, LiveTrip } from '@travelbuddy/contracts';
import type { Redis } from 'ioredis';
import type pg from 'pg';
import { AppError } from '../../shared/app-error.js';
import type { TripEventsHub } from '../live-trips/events.js';
import * as liveTripsRepo from '../live-trips/repo.js';
import { applyAlternativeStopMutation } from '../live-trips/state-machine.js';
import type { WsAlternativesHandler } from '../live-trips/ws.js';
import * as repo from './repo.js';
import type { AlternativesSearchBody, ApplyAlternativeBody } from './schemas.js';
import { rankAlternatives } from './scorer.js';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60; // 24 hours
const DEFAULT_LIMIT = 10;
const DEFAULT_MAX_STRAIGHT_LINE_M = 5_000;

export interface AlternativesServiceDeps {
  pg: pg.Pool;
  redis: Redis;
  eventsHub: TripEventsHub;
  cdnBaseUrl: string;
}

export class AlternativesService implements WsAlternativesHandler {
  private readonly pg: pg.Pool;
  private readonly redis: Redis;
  private readonly eventsHub: TripEventsHub;
  private readonly cdnBaseUrl: string;

  constructor(deps: AlternativesServiceDeps) {
    this.pg = deps.pg;
    this.redis = deps.redis;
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
   * Searches nearby active POIs relative to `body.origin` (never stored or logged) and ranks
   * them by interest/group match, rating, review volume, and proximity (FR-074..079, FR-083, FR-098).
   */
  async searchAlternatives(
    userId: string,
    tripId: string,
    body: AlternativesSearchBody,
  ): Promise<{ items: AlternativeResult[] }> {
    const context = await repo.getTripItineraryContext(this.pg, userId, tripId);
    if (!context) {
      throw new AppError('not_found', 404, 'Live trip not found');
    }
    if (context.tripStatus !== 'active') {
      throw new AppError('trip_not_active', 409, 'Live trip has ended');
    }

    const limit = body.limit ?? DEFAULT_LIMIT;
    const maxStraightLineM = body.maxStraightLineM ?? DEFAULT_MAX_STRAIGHT_LINE_M;

    const [excludedPlaceIds, weights] = await Promise.all([
      repo.getExcludedPlaceIdsForAlternatives(this.pg, tripId),
      repo.getScoringWeights(this.pg),
    ]);

    const candidates = await repo.findNearbyAlternativeCandidates(this.pg, {
      origin: body.origin,
      maxStraightLineM,
      excludedPlaceIds,
      cdnBaseUrl: this.cdnBaseUrl,
    });

    const items = rankAlternatives(
      candidates,
      {
        picks: context.picks,
        groupIds: body.groupIds,
        interestIds: body.interestIds,
        maxStraightLineM,
        limit,
      },
      weights,
    );

    return { items };
  }

  /**
   * WebSocket adapter method for `alternatives.request` using the session's in-memory `lastFix`.
   */
  async searchFromPosition(
    userId: string,
    tripId: string,
    input: {
      origin: Coordinates;
      limit?: number;
      groupIds?: string[];
      interestIds?: string[];
      maxStraightLineM?: number;
    },
  ): Promise<AlternativeResult[]> {
    const res = await this.searchAlternatives(userId, tripId, input);
    return res.items;
  }

  /**
   * Replaces an unresolved stop (`upcoming` or `current`) or adds a new stop to the active
   * live trip without modifying the saved itinerary (FR-080..082, BR-017, AC-015).
   */
  async applyAlternative(
    userId: string,
    tripId: string,
    body: ApplyAlternativeBody,
    idempotencyKey?: string,
  ): Promise<LiveTrip> {
    if (body.mode === 'replace' && !body.replaceStopId) {
      throw new AppError(
        'validation_failed',
        400,
        'replaceStopId is required when mode is replace',
        {
          errors: [
            { path: '/replaceStopId', message: 'replaceStopId is required for replace mode' },
          ],
        },
      );
    }

    const cacheKey = idempotencyKey
      ? `idem:alternatives:apply:${userId}:${tripId}:${idempotencyKey}`
      : null;

    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as LiveTrip;
      }
    }

    const trip = await this.withTransaction(async (client) => {
      const tripRow = await liveTripsRepo.findTripForUpdate(client, userId, tripId);
      if (!tripRow) {
        throw new AppError('not_found', 404, 'Live trip not found');
      }
      if (tripRow.status !== 'active') {
        throw new AppError('trip_not_active', 409, 'Live trip has ended');
      }
      if (tripRow.version !== body.expectedVersion) {
        const { trip: latest } = await liveTripsRepo.hydrateLiveTrip(
          client,
          tripRow,
          this.cdnBaseUrl,
        );
        throw new AppError(
          'version_conflict',
          409,
          `Expected version ${body.expectedVersion}, current version is ${tripRow.version}`,
          { latest },
        );
      }

      const activePlace = await repo.isActivePlace(client, body.placeId);
      if (!activePlace) {
        throw new AppError('invalid_place', 422, 'Place not found or inactive');
      }

      const stopRows = await liveTripsRepo.findTripStopRows(client, tripId, true);
      const normalized = applyAlternativeStopMutation(stopRows.map(liveTripsRepo.toStopState), {
        mode: body.mode,
        placeId: body.placeId,
        newStopId: randomUUID(),
        replaceStopId: body.replaceStopId,
        position: body.position,
      });

      const updatedRow = await liveTripsRepo.syncTripAndStops(
        client,
        tripId,
        normalized,
        tripRow.version + 1,
      );
      const hydrated = await liveTripsRepo.hydrateLiveTrip(client, updatedRow, this.cdnBaseUrl);
      return hydrated.trip;
    });

    if (cacheKey) {
      await this.redis.set(cacheKey, JSON.stringify(trip), 'EX', IDEMPOTENCY_TTL_SECONDS);
    }

    await this.eventsHub.publishTripState(trip);
    return trip;
  }
}
