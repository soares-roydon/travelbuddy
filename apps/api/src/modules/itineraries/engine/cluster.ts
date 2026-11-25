import type { Coordinates } from '@travelbuddy/contracts';
import { haversineDistanceM } from '../../../shared/routing-adapter.js';
import type { ScoredPlace } from '../../../shared/scorer.js';
import {
  addDaysIsoDate,
  isPlaceOpenOnWeekday,
  isoDateWeekday,
  type OpeningHours,
} from './opening-hours.js';

export interface ClusteredDay {
  dayNo: number;
  date: string;
  stops: ScoredPlace[];
}

interface DayCluster {
  stops: ScoredPlace[];
  centroid: Coordinates;
  totalScore: number;
  targetCapacity: number;
}

function updateCentroid(stops: readonly ScoredPlace[], fallback: Coordinates): Coordinates {
  if (stops.length === 0) return fallback;
  let lat = 0;
  let lng = 0;
  for (const s of stops) {
    lat += s.candidate.place.location.lat;
    lng += s.candidate.place.location.lng;
  }
  return { lat: lat / stops.length, lng: lng / stops.length };
}

/**
 * Deterministic farthest-first seed selection to partition selected stops into `K` geographic clusters.
 * Balances spatial compactness, total score across days, and capacity constraints.
 */
export function clusterIntoDays(
  selected: readonly ScoredPlace[],
  start: Coordinates,
  requestedDays: number,
  startDate: string,
  openingHoursByPlaceId?: ReadonlyMap<string, OpeningHours | null>,
): ClusteredDay[] {
  if (selected.length === 0 || requestedDays <= 0) {
    return [];
  }

  // BR-003: every generated day must have at least 1 stop
  const k = Math.min(requestedDays, selected.length);
  const dates = Array.from({ length: k }, (_, i) => addDaysIsoDate(startDate, i));

  if (k === 1) {
    return [{ dayNo: 1, date: dates[0]!, stops: [...selected] }];
  }

  // Deterministic capacity targets: distribute N items across K days evenly
  const baseCap = Math.floor(selected.length / k);
  const rem = selected.length % k;
  const capacities = Array.from({ length: k }, (_, i) => baseCap + (i < rem ? 1 : 0));

  // Pick K farthest-first seeds starting from the stop closest to `start`
  const remaining = [...selected];
  remaining.sort((a, b) => {
    const dA = haversineDistanceM(start, a.candidate.place.location);
    const dB = haversineDistanceM(start, b.candidate.place.location);
    if (Math.abs(dA - dB) > 1e-6) return dA - dB;
    return a.candidate.place.id.localeCompare(b.candidate.place.id);
  });

  const seeds: ScoredPlace[] = [];
  seeds.push(remaining.shift()!);

  while (seeds.length < k && remaining.length > 0) {
    let bestIdx = 0;
    let bestMinDist = -1;
    for (let i = 0; i < remaining.length; i++) {
      const loc = remaining[i]!.candidate.place.location;
      let minDist = Number.POSITIVE_INFINITY;
      for (const seed of seeds) {
        const d = haversineDistanceM(loc, seed.candidate.place.location);
        if (d < minDist) minDist = d;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        bestIdx = i;
      }
    }
    seeds.push(remaining.splice(bestIdx, 1)[0]!);
  }

  // Order seeds by distance from start so Day 1 starts nearest
  seeds.sort(
    (a, b) =>
      haversineDistanceM(start, a.candidate.place.location) -
      haversineDistanceM(start, b.candidate.place.location),
  );

  const clusters: DayCluster[] = seeds.map((seed, idx) => ({
    stops: [seed],
    centroid: { ...seed.candidate.place.location },
    totalScore: seed.score,
    targetCapacity: capacities[idx]!,
  }));

  // Assign remaining places in descending score order so high-scoring stops spread across days
  remaining.sort((a, b) => b.score - a.score);

  const avgScorePerStop =
    selected.reduce((acc, s) => acc + s.score, 0) / selected.length;

  // Normalize geographic distance relative to max pairwise span
  let maxDist = 1;
  for (let i = 0; i < selected.length; i++) {
    for (let j = i + 1; j < selected.length; j++) {
      const d = haversineDistanceM(
        selected[i]!.candidate.place.location,
        selected[j]!.candidate.place.location,
      );
      if (d > maxDist) maxDist = d;
    }
  }

  for (const item of remaining) {
    let bestClusterIdx = -1;
    let bestCost = Number.POSITIVE_INFINITY;

    for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
      const cluster = clusters[cIdx]!;
      if (cluster.stops.length >= cluster.targetCapacity) continue;

      const distNorm =
        haversineDistanceM(item.candidate.place.location, cluster.centroid) / maxDist;
      const targetClusterScore = cluster.targetCapacity * avgScorePerStop;
      const newScore = cluster.totalScore + item.score;
      const balancePenalty =
        targetClusterScore > 0
          ? Math.abs(newScore - targetClusterScore) / targetClusterScore
          : 0;

      // Soft opening-hours weekday bonus
      const weekday = isoDateWeekday(dates[cIdx]!);
      const hours = openingHoursByPlaceId?.get(item.candidate.place.id) ?? null;
      const closedPenalty = isPlaceOpenOnWeekday(hours, weekday) ? 0 : 0.35;

      const cost = distNorm * 0.70 + balancePenalty * 0.30 + closedPenalty;
      if (cost < bestCost) {
        bestCost = cost;
        bestClusterIdx = cIdx;
      }
    }

    if (bestClusterIdx === -1) {
      bestClusterIdx = 0;
    }

    const chosen = clusters[bestClusterIdx]!;
    chosen.stops.push(item);
    chosen.totalScore += item.score;
    chosen.centroid = updateCentroid(chosen.stops, chosen.centroid);
  }

  // Sort clusters by centroid distance to `start` so earlier days are closer
  clusters.sort(
    (a, b) => haversineDistanceM(start, a.centroid) - haversineDistanceM(start, b.centroid),
  );

  return clusters.map((cluster, idx) => ({
    dayNo: idx + 1,
    date: dates[idx]!,
    stops: cluster.stops,
  }));
}
