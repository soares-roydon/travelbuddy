import type { Coordinates } from '@travelbuddy/contracts';
import type { RoutingAdapter } from '../plugins/routing.js';

export interface RouteResult {
  distanceM: number;
  durationS: number;
  source: 'road' | 'estimated';
  geometry: string | null;
}

const EARTH_RADIUS_M = 6_371_000;
const DETOUR_FACTOR = 1.4;
const ESTIMATED_SPEED_MPS = 8.33; // ~30 km/h
export const DEFAULT_ROUTING_TIMEOUT_MS = 2000;

/** Computes WGS84 straight-line distance in meters using the Haversine formula. */
export function haversineDistanceM(origin: Coordinates, destination: Coordinates): number {
  const dLat = ((destination.lat - origin.lat) * Math.PI) / 180;
  const dLng = ((destination.lng - origin.lng) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((origin.lat * Math.PI) / 180) *
      Math.cos((destination.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Straight-line × 1.4 detour fallback estimate (BR-009, NFR-014). */
export function estimateRouteLeg(origin: Coordinates, destination: Coordinates): RouteResult {
  const straightLineM = haversineDistanceM(origin, destination);
  const distanceM = Math.round(straightLineM * DETOUR_FACTOR * 100) / 100;
  const durationS = Math.round((distanceM / ESTIMATED_SPEED_MPS) * 100) / 100;
  return {
    distanceM,
    durationS,
    source: 'estimated',
    geometry: null,
  };
}

/**
 * Calls `routingAdapter.directions` with a strict timeout (default 2s).
 * On timeout, rejection, or invalid numbers, falls back to estimated detour leg (NFR-014).
 */
export async function routeWithFallback(
  adapter: RoutingAdapter,
  origin: Coordinates,
  destination: Coordinates,
  timeoutMs = DEFAULT_ROUTING_TIMEOUT_MS,
): Promise<RouteResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Routing adapter timeout'));
      }, timeoutMs);
    });

    const result = await Promise.race([
      adapter.directions(origin, destination),
      timeoutPromise,
    ]);

    if (
      !Number.isFinite(result.distanceM) ||
      result.distanceM < 0 ||
      !Number.isFinite(result.durationS) ||
      result.durationS < 0
    ) {
      return estimateRouteLeg(origin, destination);
    }

    return {
      distanceM: result.distanceM,
      durationS: result.durationS,
      source: result.source,
      geometry: result.geometry ?? null,
    };
  } catch {
    return estimateRouteLeg(origin, destination);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
