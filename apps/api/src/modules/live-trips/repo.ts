import type pg from 'pg';
import type {
  CategoryRefSchema,
  LiveTrip,
  LiveTripStop,
  OpeningHours,
  PlaceSummary,
  StopStatus,
} from '@travelbuddy/contracts';
import type { Static } from '@sinclair/typebox';
import type { LiveTripSummary } from './schemas.js';
import type { StopState } from './state-machine.js';

type CategoryRef = Static<typeof CategoryRefSchema>;

export type DbClient = pg.Pool | pg.PoolClient;

export interface LiveTripRow {
  id: string;
  userId: string;
  itineraryId: string;
  dayNo: number;
  status: 'active' | 'ended';
  currentStopId: string | null;
  allStopsResolved: boolean;
  version: number;
  startedAt: Date;
  endedAt: Date | null;
}

export interface LiveTripStopRow {
  id: string;
  tripId: string;
  placeId: string;
  position: number;
  status: StopStatus;
  visitedAt: Date | null;
  visitedBy: 'auto' | 'manual' | null;
  arrivalRadiusM: number | null;
}

export interface LiveTripListCursor {
  startedAt: string;
  id: string;
}

interface PlaceSummaryDbRow {
  id: string;
  name: string;
  lat: number;
  lng: number;
  locality: string | null;
  tb_rating_avg: string | null;
  tb_review_count: number;
  external_rating_avg: string | null;
  external_rating_count: number | null;
  external_rating_source: string | null;
  external_rating_as_of: string | null;
  opening_hours: OpeningHours | null;
}

function normalizeCdnBase(cdnBaseUrl: string): string {
  return cdnBaseUrl.replace(/\/+$/, '');
}

function mapTripRow(row: Record<string, unknown>): LiveTripRow {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    itineraryId: row.itinerary_id as string,
    dayNo: Number(row.day_no),
    status: row.status as 'active' | 'ended',
    currentStopId: (row.current_stop_id as string | null) ?? null,
    allStopsResolved: Boolean(row.all_stops_resolved),
    version: Number(row.version),
    startedAt: row.started_at as Date,
    endedAt: (row.ended_at as Date | null) ?? null,
  };
}

/**
 * Hydrates `PlaceSummary` objects for the given `placeIds` using the same category and thumbnail
 * resolution rules as the `places` module (curated first, then newest ready community photo).
 */
export async function hydratePlaceSummaries(
  db: DbClient,
  placeIds: string[],
  cdnBaseUrl: string,
): Promise<Map<string, PlaceSummary>> {
  const result = new Map<string, PlaceSummary>();
  if (placeIds.length === 0) return result;

  const uniqueIds = [...new Set(placeIds)];
  const base = normalizeCdnBase(cdnBaseUrl);

  const placesRes = await db.query<PlaceSummaryDbRow>(
    `
    SELECT
      p.id,
      p.name,
      ST_Y(p.geom::geometry) AS lat,
      ST_X(p.geom::geometry) AS lng,
      p.locality,
      p.tb_rating_avg,
      p.tb_review_count,
      p.external_rating_avg,
      p.external_rating_count,
      p.external_rating_source,
      p.external_rating_as_of::text AS external_rating_as_of,
      p.opening_hours
    FROM places p
    WHERE p.id = ANY($1::uuid[])
    `,
    [uniqueIds],
  );
  const categoriesRes = await db.query<{
    place_id: string;
    id: string;
    slug: string;
    name: string;
    group_id: string;
    group_name: string;
  }>(
    `
    SELECT
      pc.place_id,
      c.id,
      c.slug,
      c.name,
      COALESCE(ig.id, parent_c.id, c.id) AS group_id,
      COALESCE(ig.name, parent_c.name, c.name) AS group_name
    FROM place_categories pc
    JOIN categories c ON c.id = pc.category_id
    LEFT JOIN interest_groups ig ON ig.slug = subpath(c.path, 0, 1)::text
    LEFT JOIN categories parent_c ON parent_c.path = subpath(c.path, 0, 1)
    WHERE pc.place_id = ANY($1::uuid[])
    ORDER BY COALESCE(ig.sort_order, 999) ASC, c.name ASC
    `,
    [uniqueIds],
  );
  const thumbnailsRes = await db.query<{ place_id: string; thumbnail_url: string | null }>(
    `
    WITH curated AS (
      SELECT DISTINCT ON (cp.place_id)
        cp.place_id,
        cp.thumb_url AS url
      FROM curated_photos cp
      WHERE cp.place_id = ANY($1::uuid[])
      ORDER BY cp.place_id, cp.sort_order ASC, cp.created_at ASC
    ),
    community AS (
      SELECT DISTINCT ON (r.place_id)
        r.place_id,
        v.s3_key
      FROM reviews r
      JOIN review_photos rp ON rp.review_id = r.id
      JOIN media_uploads mu ON mu.id = rp.upload_id AND mu.status = 'ready'
      JOIN media_upload_variants v ON v.upload_id = mu.id AND v.name = 'thumb'
      WHERE r.place_id = ANY($1::uuid[])
      ORDER BY r.place_id, rp.created_at DESC, rp.sort_order ASC
    )
    SELECT
      p.id AS place_id,
      COALESCE(
        curated.url,
        CASE WHEN community.s3_key IS NOT NULL THEN $2 || '/' || community.s3_key ELSE NULL END
      ) AS thumbnail_url
    FROM unnest($1::uuid[]) AS p(id)
    LEFT JOIN curated ON curated.place_id = p.id
    LEFT JOIN community ON community.place_id = p.id
    `,
    [uniqueIds, base],
  );

  const categoriesByPlace = new Map<string, CategoryRef[]>();
  for (const row of categoriesRes.rows) {
    const list = categoriesByPlace.get(row.place_id) ?? [];
    list.push({
      id: row.id,
      slug: row.slug,
      name: row.name,
      groupId: row.group_id,
      groupName: row.group_name,
    });
    categoriesByPlace.set(row.place_id, list);
  }

  const thumbnailsByPlace = new Map<string, string | null>();
  for (const row of thumbnailsRes.rows) {
    thumbnailsByPlace.set(row.place_id, row.thumbnail_url);
  }

  for (const row of placesRes.rows) {
    const hasExternal =
      row.external_rating_avg !== null &&
      row.external_rating_count !== null &&
      row.external_rating_source !== null &&
      row.external_rating_as_of !== null;

    result.set(row.id, {
      id: row.id,
      name: row.name,
      location: { lat: row.lat, lng: row.lng },
      locality: row.locality,
      categories: categoriesByPlace.get(row.id) ?? [],
      rating: {
        travelbuddy: {
          average: row.tb_rating_avg !== null ? Number(row.tb_rating_avg) : null,
          count: row.tb_review_count,
        },
        external: hasExternal
          ? {
              average: Number(row.external_rating_avg),
              count: row.external_rating_count!,
              source: row.external_rating_source!,
              asOf: row.external_rating_as_of!,
            }
          : null,
      },
      thumbnailUrl: thumbnailsByPlace.get(row.id) ?? null,
      openingHours: row.opening_hours ?? null,
    });
  }

  return result;
}

export async function findActiveTripIdByUser(
  db: DbClient,
  userId: string,
): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM live_trips WHERE user_id = $1 AND status = 'active' LIMIT 1`,
    [userId],
  );
  return rows[0]?.id ?? null;
}

export async function findItineraryForStart(
  db: DbClient,
  userId: string,
  itineraryId: string,
): Promise<{ id: string } | null> {
  const { rows } = await db.query<{ id: string }>(
    `SELECT id FROM itineraries WHERE id = $1 AND user_id = $2`,
    [itineraryId, userId],
  );
  return rows[0] ?? null;
}

export async function findItineraryDayStops(
  db: DbClient,
  itineraryId: string,
  dayNo: number,
): Promise<{ dayId: string; placeIds: string[] } | null> {
  const { rows: dayRows } = await db.query<{ id: string }>(
    `SELECT id FROM itinerary_days WHERE itinerary_id = $1 AND day_no = $2`,
    [itineraryId, dayNo],
  );
  const day = dayRows[0];
  if (!day) return null;

  const { rows: stopRows } = await db.query<{ place_id: string }>(
    `SELECT place_id FROM itinerary_stops WHERE day_id = $1 ORDER BY position ASC`,
    [day.id],
  );

  return {
    dayId: day.id,
    placeIds: stopRows.map((r) => r.place_id),
  };
}

export async function insertLiveTripWithStops(
  client: pg.PoolClient,
  params: {
    userId: string;
    itineraryId: string;
    dayNo: number;
    placeIds: string[];
  },
): Promise<LiveTripRow> {
  const { rows: tripRows } = await client.query<Record<string, unknown>>(
    `
    INSERT INTO live_trips (user_id, itinerary_id, day_no, status, all_stops_resolved, version)
    VALUES ($1, $2, $3, 'active', $4, 1)
    RETURNING *
    `,
    [params.userId, params.itineraryId, params.dayNo, params.placeIds.length === 0],
  );
  const trip = mapTripRow(tripRows[0]!);

  let currentStopId: string | null = null;
  for (let i = 0; i < params.placeIds.length; i++) {
    const position = i + 1;
    const status: StopStatus = i === 0 ? 'current' : 'upcoming';
    const { rows: stopRows } = await client.query<{ id: string }>(
      `
      INSERT INTO live_trip_stops (trip_id, place_id, position, status)
      VALUES ($1, $2, $3, $4)
      RETURNING id
      `,
      [trip.id, params.placeIds[i]!, position, status],
    );
    if (i === 0) {
      currentStopId = stopRows[0]!.id;
    }
  }

  if (currentStopId !== null) {
    await client.query(
      `UPDATE live_trips SET current_stop_id = $1 WHERE id = $2`,
      [currentStopId, trip.id],
    );
    trip.currentStopId = currentStopId;
  }

  return trip;
}

export async function findTripById(
  db: DbClient,
  userId: string,
  tripId: string,
): Promise<LiveTripRow | null> {
  const { rows } = await db.query<Record<string, unknown>>(
    `SELECT * FROM live_trips WHERE id = $1 AND user_id = $2`,
    [tripId, userId],
  );
  return rows[0] ? mapTripRow(rows[0]) : null;
}

export async function findTripForUpdate(
  client: pg.PoolClient,
  userId: string,
  tripId: string,
): Promise<LiveTripRow | null> {
  const { rows } = await client.query<Record<string, unknown>>(
    `SELECT * FROM live_trips WHERE id = $1 AND user_id = $2 FOR UPDATE`,
    [tripId, userId],
  );
  return rows[0] ? mapTripRow(rows[0]) : null;
}

export async function findActiveTripRowByUser(
  db: DbClient,
  userId: string,
): Promise<LiveTripRow | null> {
  const { rows } = await db.query<Record<string, unknown>>(
    `SELECT * FROM live_trips WHERE user_id = $1 AND status = 'active' LIMIT 1`,
    [userId],
  );
  return rows[0] ? mapTripRow(rows[0]) : null;
}

export async function findTripStopRows(
  db: DbClient,
  tripId: string,
  forUpdate = false,
): Promise<LiveTripStopRow[]> {
  const lockSql = forUpdate ? 'FOR UPDATE OF s' : '';
  const { rows } = await db.query<{
    id: string;
    trip_id: string;
    place_id: string;
    position: number;
    status: StopStatus;
    visited_at: Date | null;
    visited_by: 'auto' | 'manual' | null;
    arrival_radius_m: number | null;
  }>(
    `
    SELECT
      s.id,
      s.trip_id,
      s.place_id,
      s.position,
      s.status,
      s.visited_at,
      s.visited_by,
      p.arrival_radius_m
    FROM live_trip_stops s
    JOIN places p ON p.id = s.place_id
    WHERE s.trip_id = $1
    ORDER BY s.position ASC
    ${lockSql}
    `,
    [tripId],
  );

  return rows.map((r) => ({
    id: r.id,
    tripId: r.trip_id,
    placeId: r.place_id,
    position: Number(r.position),
    status: r.status,
    visitedAt: r.visited_at,
    visitedBy: r.visited_by,
    arrivalRadiusM: r.arrival_radius_m === null ? null : Number(r.arrival_radius_m),
  }));
}

export function toStopState(row: LiveTripStopRow): StopState {
  return {
    id: row.id,
    placeId: row.placeId,
    position: row.position,
    status: row.status,
    visitedAt: row.visitedAt ? row.visitedAt.toISOString() : null,
    visitedBy: row.visitedBy,
  };
}

export async function hydrateLiveTrip(
  db: DbClient,
  tripRow: LiveTripRow,
  cdnBaseUrl: string,
): Promise<{ trip: LiveTrip; arrivalRadiusByStopId: Map<string, number | null> }> {
  const stopRows = await findTripStopRows(db, tripRow.id);
  const placeSummaries = await hydratePlaceSummaries(
    db,
    stopRows.map((s) => s.placeId),
    cdnBaseUrl,
  );

  const arrivalRadiusByStopId = new Map<string, number | null>();
  const stops: LiveTripStop[] = stopRows.map((s) => {
    arrivalRadiusByStopId.set(s.id, s.arrivalRadiusM);
    const place = placeSummaries.get(s.placeId);
    if (!place) {
      throw new Error(`Missing place summary for place ${s.placeId}`);
    }
    return {
      id: s.id,
      placeId: s.placeId,
      place,
      position: s.position,
      status: s.status,
      visitedAt: s.visitedAt ? s.visitedAt.toISOString() : null,
      visitedBy: s.visitedBy,
    };
  });

  return {
    trip: {
      id: tripRow.id,
      itineraryId: tripRow.itineraryId,
      dayNo: tripRow.dayNo,
      status: tripRow.status,
      startedAt: tripRow.startedAt.toISOString(),
      endedAt: tripRow.endedAt ? tripRow.endedAt.toISOString() : null,
      currentStopId: tripRow.currentStopId,
      allStopsResolved: tripRow.allStopsResolved,
      version: tripRow.version,
      stops,
    },
    arrivalRadiusByStopId,
  };
}

/**
 * Persists normalized stop states (including newly added stops or reordered positions) and increments
 * the trip version inside an active transaction.
 */
export async function syncTripAndStops(
  client: pg.PoolClient,
  tripId: string,
  normalized: {
    stops: StopState[];
    currentStopId: string | null;
    allStopsResolved: boolean;
  },
  nextVersion: number,
): Promise<LiveTripRow> {
  // Temporarily negate existing positions so shifting positions never violates UNIQUE (trip_id, position)
  await client.query(
    `UPDATE live_trip_stops SET position = -position WHERE trip_id = $1 AND position > 0`,
    [tripId],
  );

  for (const stop of normalized.stops) {
    await client.query(
      `
      INSERT INTO live_trip_stops (id, trip_id, place_id, position, status, visited_at, visited_by)
      VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7)
      ON CONFLICT (id) DO UPDATE SET
        place_id = EXCLUDED.place_id,
        position = EXCLUDED.position,
        status = EXCLUDED.status,
        visited_at = EXCLUDED.visited_at,
        visited_by = EXCLUDED.visited_by
      `,
      [
        stop.id,
        tripId,
        stop.placeId,
        stop.position,
        stop.status,
        stop.visitedAt,
        stop.visitedBy,
      ],
    );
  }

  const { rows } = await client.query<Record<string, unknown>>(
    `
    UPDATE live_trips
    SET current_stop_id = $1,
        all_stops_resolved = $2,
        version = $3
    WHERE id = $4
    RETURNING *
    `,
    [normalized.currentStopId, normalized.allStopsResolved, nextVersion, tripId],
  );

  return mapTripRow(rows[0]!);
}

export async function markTripEndedRow(
  client: pg.PoolClient,
  tripId: string,
  nextVersion: number,
): Promise<LiveTripRow> {
  const { rows } = await client.query<Record<string, unknown>>(
    `
    UPDATE live_trips
    SET status = 'ended',
        ended_at = COALESCE(ended_at, now()),
        version = $1
    WHERE id = $2
    RETURNING *
    `,
    [nextVersion, tripId],
  );
  return mapTripRow(rows[0]!);
}

export async function deleteTripById(
  db: DbClient,
  userId: string,
  tripId: string,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `DELETE FROM live_trips WHERE id = $1 AND user_id = $2`,
    [tripId, userId],
  );
  return (rowCount ?? 0) > 0;
}

export interface LiveTripSummaryRow extends LiveTripSummary {
  cursorTs: string;
}

export async function listUserTripSummaries(
  db: DbClient,
  userId: string,
  limit: number,
  cursor: LiveTripListCursor | null,
): Promise<LiveTripSummaryRow[]> {
  const params: unknown[] = [userId];
  let cursorSql = '';
  if (cursor) {
    params.push(cursor.startedAt, cursor.id);
    cursorSql = `AND (t.started_at, t.id) < ($2::timestamptz, $3::uuid)`;
  }
  params.push(limit + 1);
  const limitParam = `$${params.length}`;

  const { rows } = await db.query<{
    id: string;
    itinerary_id: string;
    day_no: number;
    status: 'active' | 'ended';
    started_at: Date;
    ended_at: Date | null;
    cursor_ts: string;
    visited_count: number;
    skipped_count: number;
    stop_count: number;
  }>(
    `
    SELECT
      t.id,
      t.itinerary_id,
      t.day_no,
      t.status,
      t.started_at,
      t.ended_at,
      to_char(t.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
      COUNT(s.id) FILTER (WHERE s.status = 'visited')::int AS visited_count,
      COUNT(s.id) FILTER (WHERE s.status = 'skipped')::int AS skipped_count,
      COUNT(s.id)::int AS stop_count
    FROM live_trips t
    LEFT JOIN live_trip_stops s ON s.trip_id = t.id
    WHERE t.user_id = $1
      ${cursorSql}
    GROUP BY t.id
    ORDER BY t.started_at DESC, t.id DESC
    LIMIT ${limitParam}
    `,
    params,
  );

  return rows.map((r) => ({
    id: r.id,
    itineraryId: r.itinerary_id,
    dayNo: Number(r.day_no),
    status: r.status,
    startedAt: r.started_at.toISOString(),
    endedAt: r.ended_at ? r.ended_at.toISOString() : null,
    visitedCount: Number(r.visited_count),
    skippedCount: Number(r.skipped_count),
    stopCount: Number(r.stop_count),
    cursorTs: r.cursor_ts,
  }));
}
