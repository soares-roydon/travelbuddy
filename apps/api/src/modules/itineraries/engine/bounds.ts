import type { Coordinates } from '@travelbuddy/contracts';

export interface ServiceAreaBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Default Goa service area bounding box covering all seeded Goa POIs and coastal/ghat bounds. */
export const DEFAULT_GOA_BOUNDS: ServiceAreaBounds = {
  west: 73.60,
  south: 14.80,
  east: 74.40,
  north: 15.85,
};

/** Checks whether coordinates fall inside the configured service area bounding box. */
export function isWithinBounds(point: Coordinates, bounds: ServiceAreaBounds): boolean {
  return (
    point.lng >= bounds.west &&
    point.lng <= bounds.east &&
    point.lat >= bounds.south &&
    point.lat <= bounds.north
  );
}
