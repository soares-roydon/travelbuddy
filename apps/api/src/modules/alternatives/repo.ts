import type { Coordinates, Pick } from '@travelbuddy/contracts';
import type pg from 'pg';
import { hydratePlaceSummaries, type DbClient } from '../live-trips/repo.js';
import {
  DEFAULT_SCORING_WEIGHTS,
  type AlternativeCandidate,
  type CandidateGroupRef,
  type CandidateInterestRef,
  type ScoringWeights,
} from './scorer.js';

export interface TripItineraryContext {
  tripId: string;
  tripStatus: 'active' | 'ended';
  picks: Pick[];
}

export async function getTripItineraryContext(
  db: DbClient,
  userId: string,
  tripId: string,
): Promise<TripItineraryContext | null> {
  const { rows } = await db.query<{
    trip_id: string;
    trip_status: 'active' | 'ended';
    picks: Pick[];
  }>(
    `
    SELECT
      t.id AS trip_id,
      t.status AS trip_status,
      i.picks
    FROM live_trips t
    JOIN itineraries i ON i.id = t.itinerary_id
    WHERE t.id = $1 AND t.user_id = $2
    `,
    [tripId, userId],
  );

  const row = rows[0];
  if (!row) return null;

  return {
    tripId: row.trip_id,
    tripStatus: row.trip_status,
    picks: Array.isArray(row.picks) ? row.picks : [],
  };
}

export async function getExcludedPlaceIdsForAlternatives(
  db: DbClient,
  tripId: string,
): Promise<string[]> {
  // FR-083, BR-014 + user alignment: exclude visited, current, and upcoming stops; leave skipped eligible
  const { rows } = await db.query<{ place_id: string }>(
    `
    SELECT DISTINCT place_id
    FROM live_trip_stops
    WHERE trip_id = $1
      AND status IN ('visited', 'current', 'upcoming')
    `,
    [tripId],
  );
  return rows.map((r) => r.place_id);
}

export async function getScoringWeights(db: DbClient): Promise<ScoringWeights> {
  const { rows } = await db.query<{ key: string; value: string }>(
    `SELECT key, value FROM scoring_config`,
  );

  const weights: ScoringWeights = { ...DEFAULT_SCORING_WEIGHTS };
  for (const row of rows) {
    const num = Number(row.value);
    if (!Number.isFinite(num)) continue;
    if (row.key === 'w_s') weights.w_s = num;
    else if (row.key === 'w_b') weights.w_b = num;
    else if (row.key === 'w_r') weights.w_r = num;
    else if (row.key === 'w_v') weights.w_v = num;
    else if (row.key === 'w_t') weights.w_t = num;
    else if (row.key === 'w_p') weights.w_p = num;
  }
  return weights;
}

export async function findNearbyAlternativeCandidates(
  db: DbClient,
  params: {
    origin: Coordinates;
    maxStraightLineM: number;
    excludedPlaceIds: string[];
    cdnBaseUrl: string;
  },
): Promise<AlternativeCandidate[]> {
  const { rows: nearbyRows } = await db.query<{
    id: string;
    straight_line_m: number;
  }>(
    `
    SELECT
      p.id,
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
      AND NOT (p.id = ANY($4::uuid[]))
    ORDER BY straight_line_m ASC, p.id ASC
    LIMIT 200
    `,
    [
      params.origin.lng,
      params.origin.lat,
      params.maxStraightLineM,
      params.excludedPlaceIds,
    ],
  );

  if (nearbyRows.length === 0) return [];

  const candidateIds = nearbyRows.map((r) => r.id);
  const [summariesMap, interestsRes, groupsRes] = await Promise.all([
    hydratePlaceSummaries(db, candidateIds, params.cdnBaseUrl),
    db.query<{
      place_id: string;
      id: string;
      name: string;
      group_id: string;
    }>(
      `
      SELECT
        pi.place_id,
        i.id,
        i.name,
        i.group_id
      FROM place_interests pi
      JOIN interests i ON i.id = pi.interest_id
      WHERE pi.place_id = ANY($1::uuid[])
      `,
      [candidateIds],
    ),
    db.query<{
      place_id: string;
      group_id: string;
      group_name: string;
    }>(
      `
      SELECT DISTINCT
        pc.place_id,
        ig.id AS group_id,
        ig.name AS group_name
      FROM place_categories pc
      JOIN categories c ON c.id = pc.category_id
      JOIN interest_groups ig ON ig.slug = subpath(c.path, 0, 1)::text
      WHERE pc.place_id = ANY($1::uuid[])
      UNION
      SELECT DISTINCT
        pi.place_id,
        ig.id AS group_id,
        ig.name AS group_name
      FROM place_interests pi
      JOIN interests i ON i.id = pi.interest_id
      JOIN interest_groups ig ON ig.id = i.group_id
      WHERE pi.place_id = ANY($1::uuid[])
      `,
      [candidateIds],
    ),
  ]);

  const interestsByPlace = new Map<string, CandidateInterestRef[]>();
  for (const row of interestsRes.rows) {
    const list = interestsByPlace.get(row.place_id) ?? [];
    list.push({ id: row.id, name: row.name, groupId: row.group_id });
    interestsByPlace.set(row.place_id, list);
  }

  const groupsByPlace = new Map<string, CandidateGroupRef[]>();
  for (const row of groupsRes.rows) {
    const list = groupsByPlace.get(row.place_id) ?? [];
    list.push({ id: row.group_id, name: row.group_name });
    groupsByPlace.set(row.place_id, list);
  }

  const candidates: AlternativeCandidate[] = [];
  for (const row of nearbyRows) {
    const place = summariesMap.get(row.id);
    if (!place) continue;
    candidates.push({
      place,
      straightLineM: Number(row.straight_line_m),
      interests: interestsByPlace.get(row.id) ?? [],
      groups: groupsByPlace.get(row.id) ?? [],
    });
  }

  return candidates;
}

export async function isActivePlace(db: DbClient, placeId: string): Promise<boolean> {
  const { rowCount } = await db.query(
    `SELECT 1 FROM places WHERE id = $1 AND is_active = true`,
    [placeId],
  );
  return (rowCount ?? 0) > 0;
}
