import { randomUUID } from 'node:crypto';
import type { Static } from '@sinclair/typebox';
import type {
  CategoryRefSchema,
  Coordinates,
  ItineraryInput,
  Pick,
  PlaceSummary,
} from '@travelbuddy/contracts';
import type pg from 'pg';
import { AppError } from '../../shared/app-error.js';
import type { ScoreablePlace, TaxonomyNameLookup } from '../../shared/scorer.js';
import type { OpeningHours } from './engine/opening-hours.js';
import type { ItinerarySummary } from './schemas.js';

export type DbClient = pg.Pool | pg.PoolClient;
type CategoryRef = Static<typeof CategoryRefSchema>;

function isPoolClient(db: DbClient): db is pg.PoolClient {
  return 'release' in db;
}

/** Runs query tasks in parallel on a `pg.Pool`, or sequentially on a single `pg.PoolClient` to avoid pg deprecation warnings. */
export async function queryAll<T extends readonly unknown[]>(
  db: DbClient,
  tasks: { [K in keyof T]: () => Promise<T[K]> },
): Promise<T> {
  if (!isPoolClient(db)) {
    return Promise.all(tasks.map((fn) => fn())) as unknown as Promise<T>;
  }
  const results: unknown[] = [];
  for (const fn of tasks) {
    results.push(await fn());
  }
  return results as unknown as T;
}

export interface ItineraryRecord {
  id: string;
  version: number;
  title: string | null;
  start: { lat: number; lng: number; label?: string };
  startDate: string;
  radiusM: number;
  picks: Pick[];
  days: Array<{
    dayNo: number;
    date: string;
    stops: Array<{
      id: string;
      position: number;
      placeId: string;
      plannedMinutes: number | null;
    }>;
  }>;
  createdAt: string;
  updatedAt: string;
}

export interface ItinerarySummaryRow extends ItinerarySummary {
  cursorTs: string;
}

export interface ItineraryCursor {
  createdAt: string;
  id: string;
}

interface PlaceDbRow {
  id: string;
  name: string;
  locality: string | null;
  lat: number;
  lng: number;
  opening_hours: OpeningHours | null;
  tb_rating_avg: string | null;
  tb_review_count: number;
  external_rating_avg: string | null;
  external_rating_count: number | null;
  external_rating_source: string | null;
  external_rating_as_of: string | null;
  straight_line_m?: number;
}

interface CategoryRow {
  place_id: string;
  id: string;
  slug: string;
  name: string;
  group_id: string;
  group_name: string;
}

function normalizeCdnBase(cdnBaseUrl: string): string {
  return cdnBaseUrl.replace(/\/+$/, '');
}

function buildRatingSummary(row: PlaceDbRow): PlaceSummary['rating'] {
  const hasExternal =
    row.external_rating_avg !== null &&
    row.external_rating_count !== null &&
    row.external_rating_source !== null &&
    row.external_rating_as_of !== null;

  return {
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
  };
}

async function fetchCategoriesByPlaceIds(
  db: DbClient,
  placeIds: string[],
): Promise<Map<string, CategoryRef[]>> {
  const map = new Map<string, CategoryRef[]>();
  if (placeIds.length === 0) return map;

  const { rows } = await db.query<CategoryRow>(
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
    [placeIds],
  );

  for (const row of rows) {
    const list = map.get(row.place_id) ?? [];
    list.push({
      id: row.id,
      slug: row.slug,
      name: row.name,
      groupId: row.group_id,
      groupName: row.group_name,
    });
    map.set(row.place_id, list);
  }
  return map;
}

async function fetchThumbnailsByPlaceIds(
  db: DbClient,
  placeIds: string[],
  cdnBaseUrl: string,
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (placeIds.length === 0) return map;

  const base = normalizeCdnBase(cdnBaseUrl);
  const { rows } = await db.query<{ place_id: string; thumbnail_url: string | null }>(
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
    [placeIds, base],
  );

  for (const row of rows) {
    map.set(row.place_id, row.thumbnail_url);
  }
  return map;
}

async function fetchPlaceInterestsByPlaceIds(
  db: DbClient,
  placeIds: string[],
): Promise<Map<string, { interestIds: string[]; groupIds: string[] }>> {
  const map = new Map<string, { interestIds: string[]; groupIds: string[] }>();
  if (placeIds.length === 0) return map;

  const { rows } = await db.query<{
    place_id: string;
    interest_id: string;
    group_id: string;
  }>(
    `
    SELECT pi.place_id, pi.interest_id, i.group_id
    FROM place_interests pi
    JOIN interests i ON i.id = pi.interest_id
    WHERE pi.place_id = ANY($1::uuid[])
    `,
    [placeIds],
  );

  for (const row of rows) {
    const entry = map.get(row.place_id) ?? { interestIds: [], groupIds: [] };
    entry.interestIds.push(row.interest_id);
    if (!entry.groupIds.includes(row.group_id)) {
      entry.groupIds.push(row.group_id);
    }
    map.set(row.place_id, entry);
  }
  return map;
}

async function hydratePlacesFromRows(
  db: DbClient,
  rows: PlaceDbRow[],
  cdnBaseUrl: string,
): Promise<{
  places: ScoreablePlace[];
  openingHoursByPlaceId: Map<string, OpeningHours | null>;
}> {
  const placeIds = rows.map((r) => r.id);
  const [categoriesMap, thumbnailsMap, interestsMap] = await queryAll(db, [
    () => fetchCategoriesByPlaceIds(db, placeIds),
    () => fetchThumbnailsByPlaceIds(db, placeIds, cdnBaseUrl),
    () => fetchPlaceInterestsByPlaceIds(db, placeIds),
  ]);

  const openingHoursByPlaceId = new Map<string, OpeningHours | null>();
  const places: ScoreablePlace[] = rows.map((row) => {
    const categories = categoriesMap.get(row.id) ?? [];
    const interestData = interestsMap.get(row.id) ?? { interestIds: [], groupIds: [] };
    const groupIds = new Set<string>(interestData.groupIds);
    for (const c of categories) {
      groupIds.add(c.groupId);
    }

    const summary: PlaceSummary = {
      id: row.id,
      name: row.name,
      location: { lat: row.lat, lng: row.lng },
      locality: row.locality,
      categories,
      rating: buildRatingSummary(row),
      thumbnailUrl: thumbnailsMap.get(row.id) ?? null,
      openingHours: row.opening_hours ?? null,
    };
    if (row.straight_line_m !== undefined) {
      summary.straightLineM = Number(row.straight_line_m);
    }

    openingHoursByPlaceId.set(row.id, row.opening_hours ?? null);

    return {
      place: summary,
      interestIds: interestData.interestIds,
      groupIds: [...groupIds],
    };
  });

  return { places, openingHoursByPlaceId };
}

/** Reads scoring weights from `scoring_config`. */
export async function getScoringConfigRows(
  db: DbClient,
): Promise<Array<{ key: string; value: string }>> {
  const { rows } = await db.query<{ key: string; value: string }>(
    'SELECT key, value::text AS value FROM scoring_config',
  );
  return rows;
}

/**
 * Validates that all `groupId`s exist and all `interestId`s exist inside their declared `groupId`.
 * Throws `422 invalid_pick` otherwise. Also returns name lookup maps for `StopReason` labels.
 */
export async function validatePicksAndLoadNames(
  db: DbClient,
  picks: readonly Pick[],
): Promise<TaxonomyNameLookup> {
  const groupIds = [...new Set(picks.map((p) => p.groupId))];
  const interestIds = [...new Set(picks.flatMap((p) => p.interestIds))];

  const [groupsRes, interestsRes] = await queryAll(db, [
    () =>
      db.query<{ id: string; name: string }>(
        'SELECT id, name FROM interest_groups WHERE id = ANY($1::uuid[])',
        [groupIds],
      ),
    () =>
      interestIds.length > 0
        ? db.query<{ id: string; name: string; group_id: string }>(
            'SELECT id, name, group_id FROM interests WHERE id = ANY($1::uuid[])',
            [interestIds],
          )
        : Promise.resolve({ rows: [] as Array<{ id: string; name: string; group_id: string }> }),
  ]);

  const groupNamesById = new Map(groupsRes.rows.map((r) => [r.id, r.name]));
  const interestById = new Map(interestsRes.rows.map((r) => [r.id, r]));
  const interestNamesById = new Map(interestsRes.rows.map((r) => [r.id, r.name]));

  const seenGroups = new Set<string>();
  for (const pick of picks) {
    if (seenGroups.has(pick.groupId)) {
      throw new AppError('invalid_pick', 422, `Duplicate groupId ${pick.groupId} in picks`);
    }
    seenGroups.add(pick.groupId);

    if (!groupNamesById.has(pick.groupId)) {
      throw new AppError('invalid_pick', 422, `Unknown groupId ${pick.groupId}`);
    }

    for (const interestId of pick.interestIds) {
      const interest = interestById.get(interestId);
      if (!interest || interest.group_id !== pick.groupId) {
        throw new AppError(
          'invalid_pick',
          422,
          `Interest ${interestId} is unknown or does not belong to group ${pick.groupId}`,
        );
      }
    }
  }

  return { groupNamesById, interestNamesById };
}

/** Loads taxonomy names for hydration of saved itineraries (best-effort for stored picks). */
export async function loadTaxonomyNamesForPicks(
  db: DbClient,
  picks: readonly Pick[],
): Promise<TaxonomyNameLookup> {
  const groupIds = [...new Set(picks.map((p) => p.groupId))];
  const interestIds = [...new Set(picks.flatMap((p) => p.interestIds))];

  const [groupsRes, interestsRes] = await queryAll(db, [
    () =>
      groupIds.length > 0
        ? db.query<{ id: string; name: string }>(
            'SELECT id, name FROM interest_groups WHERE id = ANY($1::uuid[])',
            [groupIds],
          )
        : Promise.resolve({ rows: [] as Array<{ id: string; name: string }> }),
    () =>
      interestIds.length > 0
        ? db.query<{ id: string; name: string }>(
            'SELECT id, name FROM interests WHERE id = ANY($1::uuid[])',
            [interestIds],
          )
        : Promise.resolve({ rows: [] as Array<{ id: string; name: string }> }),
  ]);

  return {
    groupNamesById: new Map(groupsRes.rows.map((r) => [r.id, r.name])),
    interestNamesById: new Map(interestsRes.rows.map((r) => [r.id, r.name])),
  };
}

/** Queries active candidate places within `radiusM` matching at least one picked group. */
export async function findCandidatePlaces(
  db: DbClient,
  start: Coordinates,
  radiusM: number,
  groupIds: string[],
  cdnBaseUrl: string,
): Promise<{
  candidates: ScoreablePlace[];
  openingHoursByPlaceId: Map<string, OpeningHours | null>;
  vMax: number;
}> {
  const [{ rows }, vMaxRes] = await queryAll(db, [
    () =>
      db.query<PlaceDbRow>(
        `
      SELECT
        p.id,
        p.name,
        p.locality,
        ST_Y(p.geom::geometry) AS lat,
        ST_X(p.geom::geometry) AS lng,
        p.opening_hours,
        p.tb_rating_avg,
        p.tb_review_count,
        p.external_rating_avg,
        p.external_rating_count,
        p.external_rating_source,
        to_char(p.external_rating_as_of, 'YYYY-MM-DD') AS external_rating_as_of,
        ST_Distance(
          p.geom,
          ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography
        ) AS straight_line_m
      FROM places p
      WHERE p.is_active = true
        AND ST_DWithin(
          p.geom,
          ST_SetSRID(ST_MakePoint($1, $2), 4326)::geography,
          $3
        )
        AND (
          EXISTS (
            SELECT 1
            FROM place_categories pc
            JOIN categories c ON c.id = pc.category_id
            JOIN interest_groups ig ON ig.slug = subpath(c.path, 0, 1)::text
            WHERE pc.place_id = p.id
              AND ig.id = ANY($4::uuid[])
          )
          OR EXISTS (
            SELECT 1
            FROM place_interests pi
            JOIN interests i ON i.id = pi.interest_id
            WHERE pi.place_id = p.id
              AND i.group_id = ANY($4::uuid[])
          )
        )
      ORDER BY straight_line_m ASC, p.id ASC
      `,
        [start.lng, start.lat, radiusM, groupIds],
      ),
    () =>
      db.query<{ v_max: number }>(
        `SELECT COALESCE(MAX(tb_review_count + COALESCE(external_rating_count, 0)), 0)::int AS v_max
       FROM places
       WHERE is_active = true`,
      ),
  ]);

  const { places, openingHoursByPlaceId } = await hydratePlacesFromRows(db, rows, cdnBaseUrl);
  return {
    candidates: places,
    openingHoursByPlaceId,
    vMax: vMaxRes.rows[0]?.v_max ?? 0,
  };
}

/** Loads places by IDs (optionally restricted to active places) and returns a map keyed by `placeId`. */
export async function findPlacesMapByIds(
  db: DbClient,
  placeIds: string[],
  cdnBaseUrl: string,
  activeOnly = true,
): Promise<Map<string, ScoreablePlace>> {
  const uniqueIds = [...new Set(placeIds)];
  if (uniqueIds.length === 0) return new Map();

  const activeClause = activeOnly ? 'AND p.is_active = true' : '';
  const { rows } = await db.query<PlaceDbRow>(
    `
    SELECT
      p.id,
      p.name,
      p.locality,
      ST_Y(p.geom::geometry) AS lat,
      ST_X(p.geom::geometry) AS lng,
      p.opening_hours,
      p.tb_rating_avg,
      p.tb_review_count,
      p.external_rating_avg,
      p.external_rating_count,
      p.external_rating_source,
      to_char(p.external_rating_as_of, 'YYYY-MM-DD') AS external_rating_as_of
    FROM places p
    WHERE p.id = ANY($1::uuid[])
      ${activeClause}
    `,
    [uniqueIds],
  );

  const { places } = await hydratePlacesFromRows(db, rows, cdnBaseUrl);
  return new Map(places.map((p) => [p.place.id, p]));
}

/** Locks user row inside a transaction to serialize per-user itinerary cap checks. */
export async function lockUserForItineraryWrite(
  client: pg.PoolClient,
  userId: string,
): Promise<void> {
  await client.query('SELECT id FROM users WHERE id = $1::uuid FOR UPDATE', [userId]);
}

/** Counts saved itineraries owned by `userId`. */
export async function countUserItineraries(db: DbClient, userId: string): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    'SELECT COUNT(*)::int AS count FROM itineraries WHERE user_id = $1::uuid',
    [userId],
  );
  return rows[0]?.count ?? 0;
}

/** Inserts a new itinerary, its days, and its stops inside a transaction. */
export async function insertItinerary(
  client: pg.PoolClient,
  userId: string,
  input: ItineraryInput,
  dayDates: readonly string[],
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `
    INSERT INTO itineraries (
      user_id, version, title, start_lat, start_lng, start_label, start_date, radius_m, picks
    )
    VALUES ($1::uuid, 1, $2, $3, $4, $5, $6::date, $7, $8::jsonb)
    RETURNING id
    `,
    [
      userId,
      input.title ?? null,
      input.start.lat,
      input.start.lng,
      input.start.label ?? null,
      input.startDate,
      input.radiusM,
      JSON.stringify(input.picks),
    ],
  );

  const itineraryId = rows[0]!.id;

  for (let dIdx = 0; dIdx < input.days.length; dIdx++) {
    const day = input.days[dIdx]!;
    const date = dayDates[dIdx]!;
    const { rows: dayRows } = await client.query<{ id: string }>(
      `
      INSERT INTO itinerary_days (itinerary_id, day_no, date)
      VALUES ($1::uuid, $2, $3::date)
      RETURNING id
      `,
      [itineraryId, day.dayNo, date],
    );
    const dayId = dayRows[0]!.id;

    for (let sIdx = 0; sIdx < day.stops.length; sIdx++) {
      const stop = day.stops[sIdx]!;
      await client.query(
        `
        INSERT INTO itinerary_stops (day_id, place_id, position, planned_minutes)
        VALUES ($1::uuid, $2::uuid, $3, $4)
        `,
        [dayId, stop.placeId, sIdx + 1, stop.plannedMinutes ?? null],
      );
    }
  }

  return itineraryId;
}

/**
 * Replaces an existing itinerary's header, days, and stops, incrementing `version`.
 * Preserves existing stop UUIDs when the same `placeId` remains on the same `dayNo` (API spec §4.4).
 */
export async function replaceItinerary(
  client: pg.PoolClient,
  itineraryId: string,
  userId: string,
  input: ItineraryInput,
  dayDates: readonly string[],
): Promise<void> {
  const { rows: existingStopRows } = await client.query<{
    id: string;
    day_no: number;
    place_id: string;
  }>(
    `
    SELECT s.id, d.day_no, s.place_id
    FROM itinerary_stops s
    JOIN itinerary_days d ON d.id = s.day_id
    WHERE d.itinerary_id = $1::uuid
    ORDER BY d.day_no ASC, s.position ASC
    `,
    [itineraryId],
  );

  const reusableIds = new Map<string, string[]>();
  for (const row of existingStopRows) {
    const key = `${row.day_no}:${row.place_id}`;
    const list = reusableIds.get(key) ?? [];
    list.push(row.id);
    reusableIds.set(key, list);
  }

  await client.query(
    `
    UPDATE itineraries
    SET
      version = version + 1,
      title = $3,
      start_lat = $4,
      start_lng = $5,
      start_label = $6,
      start_date = $7::date,
      radius_m = $8,
      picks = $9::jsonb,
      updated_at = now()
    WHERE id = $1::uuid
      AND user_id = $2::uuid
    `,
    [
      itineraryId,
      userId,
      input.title ?? null,
      input.start.lat,
      input.start.lng,
      input.start.label ?? null,
      input.startDate,
      input.radiusM,
      JSON.stringify(input.picks),
    ],
  );

  await client.query('DELETE FROM itinerary_days WHERE itinerary_id = $1::uuid', [itineraryId]);

  for (let dIdx = 0; dIdx < input.days.length; dIdx++) {
    const day = input.days[dIdx]!;
    const date = dayDates[dIdx]!;
    const { rows: dayRows } = await client.query<{ id: string }>(
      `
      INSERT INTO itinerary_days (itinerary_id, day_no, date)
      VALUES ($1::uuid, $2, $3::date)
      RETURNING id
      `,
      [itineraryId, day.dayNo, date],
    );
    const dayId = dayRows[0]!.id;

    for (let sIdx = 0; sIdx < day.stops.length; sIdx++) {
      const stop = day.stops[sIdx]!;
      const poolKey = `${day.dayNo}:${stop.placeId}`;
      const existingList = reusableIds.get(poolKey);
      const stopId =
        existingList && existingList.length > 0 ? existingList.shift()! : randomUUID();

      await client.query(
        `
        INSERT INTO itinerary_stops (id, day_id, place_id, position, planned_minutes)
        VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5)
        `,
        [stopId, dayId, stop.placeId, sIdx + 1, stop.plannedMinutes ?? null],
      );
    }
  }
}

/** Lists summaries of itineraries owned by `userId` ordered newest first. */
export async function listItineraries(
  db: DbClient,
  userId: string,
  limit: number,
  cursor: ItineraryCursor | null,
): Promise<ItinerarySummaryRow[]> {
  const values: unknown[] = [userId];
  let cursorClause = '';

  if (cursor) {
    values.push(cursor.createdAt, cursor.id);
    cursorClause = `AND (i.created_at < $2::timestamptz OR (i.created_at = $2::timestamptz AND i.id < $3::uuid))`;
  }

  values.push(limit + 1);
  const limitParam = `$${values.length}`;

  const { rows } = await db.query<{
    id: string;
    title: string | null;
    start_date: string;
    day_count: number;
    stop_count: number;
    updated_at: Date;
    cursor_ts: string;
  }>(
    `
    SELECT
      i.id,
      i.title,
      to_char(i.start_date, 'YYYY-MM-DD') AS start_date,
      COUNT(DISTINCT d.id)::int AS day_count,
      COUNT(s.id)::int AS stop_count,
      i.updated_at,
      to_char(i.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts
    FROM itineraries i
    LEFT JOIN itinerary_days d ON d.itinerary_id = i.id
    LEFT JOIN itinerary_stops s ON s.day_id = d.id
    WHERE i.user_id = $1::uuid
      ${cursorClause}
    GROUP BY i.id
    ORDER BY i.created_at DESC, i.id DESC
    LIMIT ${limitParam}
    `,
    values,
  );

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    startDate: r.start_date,
    dayCount: r.day_count,
    stopCount: r.stop_count,
    updatedAt: r.updated_at.toISOString(),
    cursorTs: r.cursor_ts,
  }));
}

/** Fetches a single itinerary owned by `userId` (optionally locking the header row FOR UPDATE). */
export async function findItineraryRecordById(
  db: DbClient,
  itineraryId: string,
  userId: string,
  forUpdate = false,
): Promise<ItineraryRecord | null> {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const { rows } = await db.query<{
    id: string;
    version: number;
    title: string | null;
    start_lat: number;
    start_lng: number;
    start_label: string | null;
    start_date: string;
    radius_m: number;
    picks: Pick[];
    created_at: Date;
    updated_at: Date;
  }>(
    `
    SELECT
      id,
      version,
      title,
      start_lat,
      start_lng,
      start_label,
      to_char(start_date, 'YYYY-MM-DD') AS start_date,
      radius_m,
      picks,
      created_at,
      updated_at
    FROM itineraries
    WHERE id = $1::uuid
      AND user_id = $2::uuid
    ${lockClause}
    `,
    [itineraryId, userId],
  );

  const row = rows[0];
  if (!row) return null;

  const { rows: stopRows } = await db.query<{
    day_no: number;
    date: string;
    stop_id: string | null;
    position: number | null;
    place_id: string | null;
    planned_minutes: number | null;
  }>(
    `
    SELECT
      d.day_no,
      to_char(d.date, 'YYYY-MM-DD') AS date,
      s.id AS stop_id,
      s.position,
      s.place_id,
      s.planned_minutes
    FROM itinerary_days d
    LEFT JOIN itinerary_stops s ON s.day_id = d.id
    WHERE d.itinerary_id = $1::uuid
    ORDER BY d.day_no ASC, s.position ASC
    `,
    [itineraryId],
  );

  const dayMap = new Map<
    number,
    {
      dayNo: number;
      date: string;
      stops: Array<{
        id: string;
        position: number;
        placeId: string;
        plannedMinutes: number | null;
      }>;
    }
  >();

  for (const sr of stopRows) {
    let day = dayMap.get(sr.day_no);
    if (!day) {
      day = { dayNo: sr.day_no, date: sr.date, stops: [] };
      dayMap.set(sr.day_no, day);
    }
    if (sr.stop_id && sr.place_id && sr.position !== null) {
      day.stops.push({
        id: sr.stop_id,
        position: sr.position,
        placeId: sr.place_id,
        plannedMinutes: sr.planned_minutes,
      });
    }
  }

  const start: ItineraryRecord['start'] = {
    lat: Number(row.start_lat),
    lng: Number(row.start_lng),
  };
  if (row.start_label !== null) {
    start.label = row.start_label;
  }

  return {
    id: row.id,
    version: Number(row.version),
    title: row.title,
    start,
    startDate: row.start_date,
    radiusM: Number(row.radius_m),
    picks: row.picks,
    days: [...dayMap.values()],
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** Updates only `title` (if provided) and `updated_at` without bumping `version`. */
export async function updateItineraryTitle(
  db: DbClient,
  itineraryId: string,
  userId: string,
  titleProvided: boolean,
  title: string | null,
): Promise<boolean> {
  const { rowCount } = await db.query(
    `
    UPDATE itineraries
    SET
      title = CASE WHEN $3::boolean THEN $4 ELSE title END,
      updated_at = now()
    WHERE id = $1::uuid
      AND user_id = $2::uuid
    `,
    [itineraryId, userId, titleProvided, title],
  );
  return (rowCount ?? 0) > 0;
}

/** Checks whether an itinerary is currently referenced by an active live trip. */
export async function hasActiveLiveTrip(
  client: pg.PoolClient,
  itineraryId: string,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `SELECT 1 FROM live_trips WHERE itinerary_id = $1::uuid AND status = 'active' LIMIT 1`,
    [itineraryId],
  );
  return (rowCount ?? 0) > 0;
}

/** Deletes ended live trips referencing this itinerary so FK deletion succeeds cleanly. */
export async function deleteEndedLiveTripsForItinerary(
  client: pg.PoolClient,
  itineraryId: string,
): Promise<void> {
  await client.query(
    `DELETE FROM live_trips WHERE itinerary_id = $1::uuid AND status = 'ended'`,
    [itineraryId],
  );
}

/** Deletes an itinerary owned by `userId`. */
export async function deleteItinerary(
  client: pg.PoolClient,
  itineraryId: string,
  userId: string,
): Promise<boolean> {
  const { rowCount } = await client.query(
    'DELETE FROM itineraries WHERE id = $1::uuid AND user_id = $2::uuid',
    [itineraryId, userId],
  );
  return (rowCount ?? 0) > 0;
}
