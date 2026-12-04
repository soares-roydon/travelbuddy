import type pg from 'pg';
import type { Static } from '@sinclair/typebox';
import type {
  Coordinates,
  Interest,
  Photo,
  Place,
  PlaceSummary,
  Taxonomy,
  TaxonomyGroupSchema,
  CategoryRefSchema,
  OpeningHoursSchema,
  PlaceMarkerSchema,
} from '@travelbuddy/contracts';
import {
  escapeLike,
  type BBox,
  type PlacesCursor,
  type PlacesSortMode,
} from './validators.js';

type TaxonomyGroup = Static<typeof TaxonomyGroupSchema>;
type CategoryRef = Static<typeof CategoryRefSchema>;
type OpeningHours = Static<typeof OpeningHoursSchema>;
type PlaceMarker = Static<typeof PlaceMarkerSchema>;

export interface FindPlacesFilter {
  q?: string;
  near?: Coordinates;
  radiusM?: number;
  bbox?: BBox;
  groupIds?: string[];
  interestIds?: string[];
  limit: number;
  sortMode: PlacesSortMode;
  cursor?: PlacesCursor;
}

export interface FindPlacesResult {
  items: PlaceSummary[];
  lastSortMeta: PlacesCursor | null;
  hasMore: boolean;
}

export interface FindPlaceMarkersFilter {
  bbox: BBox;
  groupIds?: string[];
  limit: number;
}

interface PlaceRow {
  id: string;
  name: string;
  description: string | null;
  address: string | null;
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
  relevance?: number;
}

interface CategoryRow {
  place_id: string;
  id: string;
  slug: string;
  name: string;
  group_id: string;
  group_name: string;
}

interface InterestRow {
  id: string;
  slug: string;
  name: string;
  group_id: string;
}

function buildRatingSummary(row: PlaceRow): PlaceSummary['rating'] {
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

function normalizeCdnBase(cdnBaseUrl: string): string {
  return cdnBaseUrl.replace(/\/+$/, '');
}

async function fetchCategoriesByPlaceIds(
  pool: pg.Pool,
  placeIds: string[],
): Promise<Map<string, CategoryRef[]>> {
  const map = new Map<string, CategoryRef[]>();
  if (placeIds.length === 0) return map;

  const { rows } = await pool.query<CategoryRow>(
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
  pool: pg.Pool,
  placeIds: string[],
  cdnBaseUrl: string,
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (placeIds.length === 0) return map;

  const base = normalizeCdnBase(cdnBaseUrl);
  const { rows } = await pool.query<{ place_id: string; thumbnail_url: string | null }>(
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

/** Reads the full taxonomy ordered by `sort_order`. */
export async function getTaxonomy(pool: pg.Pool): Promise<Taxonomy> {
  const [groupsRes, interestsRes] = await Promise.all([
    pool.query<{ id: string; slug: string; name: string }>(
      'SELECT id, slug, name FROM interest_groups ORDER BY sort_order ASC, name ASC',
    ),
    pool.query<InterestRow>(
      'SELECT id, slug, name, group_id FROM interests ORDER BY sort_order ASC, name ASC',
    ),
  ]);

  const byGroup = new Map<string, Interest[]>();
  for (const row of interestsRes.rows) {
    const list = byGroup.get(row.group_id) ?? [];
    list.push({
      id: row.id,
      slug: row.slug,
      name: row.name,
      groupId: row.group_id,
    });
    byGroup.set(row.group_id, list);
  }

  const groups: TaxonomyGroup[] = groupsRes.rows.map((g) => ({
    id: g.id,
    slug: g.slug,
    name: g.name,
    interests: byGroup.get(g.id) ?? [],
  }));

  return { groups };
}

/** Searches and filters active places with deterministic keyset pagination. */
export async function findPlaces(
  pool: pg.Pool,
  filter: FindPlacesFilter,
  cdnBaseUrl: string,
): Promise<FindPlacesResult> {
  const values: unknown[] = [];
  const pushParam = (val: unknown): string => {
    values.push(val);
    return `$${values.length}`;
  };

  const selectCols = [
    'p.id',
    'p.name',
    'p.locality',
    'ST_Y(p.geom::geometry) AS lat',
    'ST_X(p.geom::geometry) AS lng',
    'p.tb_rating_avg',
    'p.tb_review_count',
    'p.external_rating_avg',
    'p.external_rating_count',
    'p.external_rating_source',
    "to_char(p.external_rating_as_of, 'YYYY-MM-DD') AS external_rating_as_of",
    'p.opening_hours',
  ];

  const whereClauses: string[] = ['p.is_active = true'];

  if (filter.near) {
    const lngParam = pushParam(filter.near.lng);
    const latParam = pushParam(filter.near.lat);
    const pointExpr = `ST_SetSRID(ST_MakePoint(${lngParam}, ${latParam}), 4326)::geography`;
    selectCols.push(`ST_Distance(p.geom, ${pointExpr}) AS straight_line_m`);

    if (filter.radiusM !== undefined) {
      const radiusParam = pushParam(filter.radiusM);
      whereClauses.push(`ST_DWithin(p.geom, ${pointExpr}, ${radiusParam})`);
    }
  }

  if (filter.bbox) {
    const wParam = pushParam(filter.bbox.west);
    const sParam = pushParam(filter.bbox.south);
    const eParam = pushParam(filter.bbox.east);
    const nParam = pushParam(filter.bbox.north);
    whereClauses.push(
      `ST_Intersects(p.geom, ST_MakeEnvelope(${wParam}, ${sParam}, ${eParam}, ${nParam}, 4326)::geography)`,
    );
  }

  if (filter.groupIds && filter.groupIds.length > 0) {
    const gParam = pushParam(filter.groupIds);
    whereClauses.push(`(
      EXISTS (
        SELECT 1
        FROM place_categories pc
        JOIN categories c ON c.id = pc.category_id
        JOIN interest_groups ig ON ig.slug = subpath(c.path, 0, 1)::text
        WHERE pc.place_id = p.id
          AND ig.id = ANY(${gParam}::uuid[])
      )
      OR EXISTS (
        SELECT 1
        FROM place_interests pi
        JOIN interests i ON i.id = pi.interest_id
        WHERE pi.place_id = p.id
          AND i.group_id = ANY(${gParam}::uuid[])
      )
    )`);
  }

  if (filter.interestIds && filter.interestIds.length > 0) {
    const iParam = pushParam(filter.interestIds);
    whereClauses.push(`EXISTS (
      SELECT 1
      FROM place_interests pi
      WHERE pi.place_id = p.id
        AND pi.interest_id = ANY(${iParam}::uuid[])
    )`);
  }

  if (filter.q) {
    const escaped = escapeLike(filter.q);
    const patternParam = pushParam(`%${escaped}%`);
    whereClauses.push(`(
      p.name ILIKE ${patternParam} ESCAPE '\\'
      OR COALESCE(p.locality, '') ILIKE ${patternParam} ESCAPE '\\'
      OR COALESCE(p.description, '') ILIKE ${patternParam} ESCAPE '\\'
    )`);

    if (filter.sortMode === 'q') {
      const exactParam = pushParam(filter.q);
      const prefixParam = pushParam(`${escaped}%`);
      selectCols.push(`(
        CASE
          WHEN lower(p.name) = lower(${exactParam}) THEN 4
          WHEN p.name ILIKE ${prefixParam} ESCAPE '\\' THEN 3
          WHEN p.name ILIKE ${patternParam} ESCAPE '\\' THEN 2
          WHEN COALESCE(p.locality, '') ILIKE ${patternParam} ESCAPE '\\' THEN 1
          ELSE 0
        END
      ) AS relevance`);
    }
  }

  let cursorClause = '';
  let orderBy = 'f.name ASC, f.id ASC';

  if (filter.sortMode === 'near') {
    orderBy = 'f.straight_line_m ASC, f.id ASC';
    if (filter.cursor && filter.cursor.mode === 'near') {
      const dParam = pushParam(filter.cursor.d);
      const idParam = pushParam(filter.cursor.id);
      cursorClause = `WHERE (f.straight_line_m > ${dParam} OR (f.straight_line_m = ${dParam} AND f.id > ${idParam}::uuid))`;
    }
  } else if (filter.sortMode === 'q') {
    orderBy = 'f.relevance DESC, f.name ASC, f.id ASC';
    if (filter.cursor && filter.cursor.mode === 'q') {
      const rParam = pushParam(filter.cursor.r);
      const nParam = pushParam(filter.cursor.n);
      const idParam = pushParam(filter.cursor.id);
      cursorClause = `WHERE (
        f.relevance < ${rParam}
        OR (f.relevance = ${rParam} AND (f.name > ${nParam} OR (f.name = ${nParam} AND f.id > ${idParam}::uuid)))
      )`;
    }
  } else if (filter.cursor && filter.cursor.mode === 'name') {
    const nParam = pushParam(filter.cursor.n);
    const idParam = pushParam(filter.cursor.id);
    cursorClause = `WHERE (f.name > ${nParam} OR (f.name = ${nParam} AND f.id > ${idParam}::uuid))`;
  }

  const limitParam = pushParam(filter.limit + 1);

  const sql = `
    WITH filtered AS (
      SELECT ${selectCols.join(', ')}
      FROM places p
      WHERE ${whereClauses.join(' AND ')}
    )
    SELECT f.*
    FROM filtered f
    ${cursorClause}
    ORDER BY ${orderBy}
    LIMIT ${limitParam}
  `;

  const { rows } = await pool.query<PlaceRow>(sql, values);
  const hasMore = rows.length > filter.limit;
  const pageRows = hasMore ? rows.slice(0, filter.limit) : rows;
  const placeIds = pageRows.map((r) => r.id);

  const [categoriesMap, thumbnailsMap] = await Promise.all([
    fetchCategoriesByPlaceIds(pool, placeIds),
    fetchThumbnailsByPlaceIds(pool, placeIds, cdnBaseUrl),
  ]);

  const items: PlaceSummary[] = pageRows.map((row) => {
    const summary: PlaceSummary = {
      id: row.id,
      name: row.name,
      location: { lat: row.lat, lng: row.lng },
      locality: row.locality,
      categories: categoriesMap.get(row.id) ?? [],
      rating: buildRatingSummary(row),
      thumbnailUrl: thumbnailsMap.get(row.id) ?? null,
      openingHours: row.opening_hours ?? null,
    };
    if (row.straight_line_m !== undefined) {
      summary.straightLineM = row.straight_line_m;
    }
    return summary;
  });

  const lastRow = pageRows.at(-1);
  let lastSortMeta: PlacesCursor | null = null;
  if (lastRow) {
    if (filter.sortMode === 'near') {
      lastSortMeta = { mode: 'near', d: lastRow.straight_line_m ?? 0, id: lastRow.id };
    } else if (filter.sortMode === 'q') {
      lastSortMeta = { mode: 'q', r: lastRow.relevance ?? 0, n: lastRow.name, id: lastRow.id };
    } else {
      lastSortMeta = { mode: 'name', n: lastRow.name, id: lastRow.id };
    }
  }

  return { items, lastSortMeta, hasMore };
}

/** Fetches lightweight map markers for active places inside a bounding box. */
export async function findPlaceMarkers(
  pool: pg.Pool,
  filter: FindPlaceMarkersFilter,
): Promise<PlaceMarker[]> {
  const values: unknown[] = [
    filter.bbox.west,
    filter.bbox.south,
    filter.bbox.east,
    filter.bbox.north,
  ];
  let groupFilterSql = '';

  if (filter.groupIds && filter.groupIds.length > 0) {
    values.push(filter.groupIds);
    const gParam = `$${values.length}`;
    groupFilterSql = `
      AND (
        EXISTS (
          SELECT 1
          FROM place_categories pc
          JOIN categories c ON c.id = pc.category_id
          JOIN interest_groups ig ON ig.slug = subpath(c.path, 0, 1)::text
          WHERE pc.place_id = p.id
            AND ig.id = ANY(${gParam}::uuid[])
        )
        OR EXISTS (
          SELECT 1
          FROM place_interests pi
          JOIN interests i ON i.id = pi.interest_id
          WHERE pi.place_id = p.id
            AND i.group_id = ANY(${gParam}::uuid[])
        )
      )
    `;
  }

  values.push(filter.limit);
  const limitParam = `$${values.length}`;

  const { rows } = await pool.query<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    group_id: string | null;
  }>(
    `
    SELECT
      p.id,
      p.name,
      ST_Y(p.geom::geometry) AS lat,
      ST_X(p.geom::geometry) AS lng,
      COALESCE(
        (
          SELECT ig.id
          FROM place_categories pc
          JOIN categories c ON c.id = pc.category_id
          JOIN interest_groups ig ON ig.slug = subpath(c.path, 0, 1)::text
          WHERE pc.place_id = p.id
          ORDER BY ig.sort_order ASC, c.slug ASC
          LIMIT 1
        ),
        (
          SELECT i.group_id
          FROM place_interests pi
          JOIN interests i ON i.id = pi.interest_id
          WHERE pi.place_id = p.id
          ORDER BY i.sort_order ASC, i.slug ASC
          LIMIT 1
        )
      ) AS group_id
    FROM places p
    WHERE p.is_active = true
      AND ST_Intersects(p.geom, ST_MakeEnvelope($1, $2, $3, $4, 4326)::geography)
      ${groupFilterSql}
    ORDER BY p.name ASC, p.id ASC
    LIMIT ${limitParam}
    `,
    values,
  );

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    location: { lat: row.lat, lng: row.lng },
    groupId: row.group_id,
  }));
}

/** Fetches full details for a single active place (capping photos to 10 newest ready). */
export async function findPlaceById(
  pool: pg.Pool,
  placeId: string,
  cdnBaseUrl: string,
): Promise<Place | null> {
  const { rows } = await pool.query<PlaceRow>(
    `
    SELECT
      p.id,
      p.name,
      p.description,
      p.address,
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
    WHERE p.id = $1::uuid
      AND p.is_active = true
    `,
    [placeId],
  );

  const row = rows[0];
  if (!row) return null;

  const base = normalizeCdnBase(cdnBaseUrl);

  const [categoriesMap, interestsRes, photosRes] = await Promise.all([
    fetchCategoriesByPlaceIds(pool, [placeId]),
    pool.query<InterestRow>(
      `
      SELECT i.id, i.slug, i.name, i.group_id
      FROM place_interests pi
      JOIN interests i ON i.id = pi.interest_id
      JOIN interest_groups ig ON ig.id = i.group_id
      WHERE pi.place_id = $1::uuid
      ORDER BY ig.sort_order ASC, i.sort_order ASC, i.name ASC
      `,
      [placeId],
    ),
    pool.query<{
      id: string;
      source: 'curated' | 'community';
      thumb_url: string;
      medium_url: string;
      large_url: string;
      width: number;
      height: number;
      credit: string | null;
      review_id: string | null;
    }>(
      `
      SELECT
        id,
        source,
        thumb_url,
        medium_url,
        large_url,
        width,
        height,
        credit,
        review_id
      FROM (
        SELECT
          cp.id,
          'curated'::text AS source,
          cp.thumb_url,
          cp.medium_url,
          cp.large_url,
          cp.width,
          cp.height,
          cp.credit,
          NULL::uuid AS review_id,
          cp.created_at,
          cp.sort_order
        FROM curated_photos cp
        WHERE cp.place_id = $1::uuid

        UNION ALL

        SELECT
          mu.id,
          'community'::text AS source,
          $2 || '/' || MAX(CASE WHEN v.name = 'thumb' THEN v.s3_key END) AS thumb_url,
          $2 || '/' || MAX(CASE WHEN v.name = 'medium' THEN v.s3_key END) AS medium_url,
          $2 || '/' || MAX(CASE WHEN v.name = 'large' THEN v.s3_key END) AS large_url,
          mu.width,
          mu.height,
          u.display_name AS credit,
          r.id AS review_id,
          rp.created_at,
          rp.sort_order
        FROM reviews r
        JOIN users u ON u.id = r.user_id
        JOIN review_photos rp ON rp.review_id = r.id
        JOIN media_uploads mu ON mu.id = rp.upload_id
          AND mu.status = 'ready'
          AND mu.width > 0
          AND mu.height > 0
        JOIN media_upload_variants v ON v.upload_id = mu.id
        WHERE r.place_id = $1::uuid
        GROUP BY mu.id, u.display_name, r.id, rp.created_at, rp.sort_order
        HAVING COUNT(DISTINCT CASE WHEN v.name IN ('thumb', 'medium', 'large') THEN v.name END) = 3
      ) combined
      ORDER BY created_at DESC, sort_order ASC
      LIMIT 10
      `,
      [placeId, base],
    ),
  ]);

  const photos: Photo[] = photosRes.rows.map((p) => ({
    id: p.id,
    source: p.source,
    urls: {
      thumb: p.thumb_url,
      medium: p.medium_url,
      large: p.large_url,
    },
    width: p.width,
    height: p.height,
    credit: p.credit,
    reviewId: p.review_id,
  }));

  const interests: Interest[] = interestsRes.rows.map((i) => ({
    id: i.id,
    slug: i.slug,
    name: i.name,
    groupId: i.group_id,
  }));

  const thumbnailUrl =
    photos.find((p) => p.source === 'curated')?.urls.thumb ??
    photos[0]?.urls.thumb ??
    null;

  return {
    id: row.id,
    name: row.name,
    location: { lat: row.lat, lng: row.lng },
    locality: row.locality,
    categories: categoriesMap.get(row.id) ?? [],
    rating: buildRatingSummary(row),
    thumbnailUrl,
    description: row.description,
    address: row.address,
    openingHours: row.opening_hours,
    interests,
    photos,
  };
}
