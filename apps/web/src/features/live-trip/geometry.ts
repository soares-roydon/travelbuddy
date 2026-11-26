import type { Coordinates, LiveTrip, PlaceSummary } from '@travelbuddy/contracts';
import type { MapRouteLine } from '@/components/map/MapView';
import type { SceneName } from '@/components/svg/Icon';
import type { RouteLeg } from '@/lib/api';

const EARTH_RADIUS_M = 6_371_000;
const ESTIMATED_SPEED_MPS = 8.33; // ~30 km/h (matches API routing-adapter fallback)

/**
 * Decodes a Google encoded polyline string (or GeoJSON LineString JSON) into GeoJSON [lng, lat] pairs.
 */
export function decodePolyline(encoded: string, precision = 5): [number, number][] {
  const trimmed = encoded.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { type?: unknown; coordinates?: unknown };
      if (parsed.type === 'LineString' && Array.isArray(parsed.coordinates)) {
        return parsed.coordinates.filter(
          (pt): pt is [number, number] =>
            Array.isArray(pt) &&
            pt.length >= 2 &&
            typeof pt[0] === 'number' &&
            typeof pt[1] === 'number',
        );
      }
    } catch {
      return [];
    }
  }

  const coordinates: [number, number][] = [];
  const factor = 10 ** precision;
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < trimmed.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      if (index >= trimmed.length) return coordinates;
      byte = trimmed.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      if (index >= trimmed.length) return coordinates;
      byte = trimmed.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coordinates.push([lng / factor, lat / factor]);
  }

  return coordinates;
}

/**
 * Computes WGS84 straight-line distance in meters.
 */
export function haversineDistanceM(a: Coordinates, b: Coordinates): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      sinLng * sinLng;
  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function estimateDurationFromMeters(distanceM: number): number {
  return Math.max(60, Math.round(distanceM / ESTIMATED_SPEED_MPS));
}

/**
 * Maps live trip stops and `/routes` legs into MapView polylines:
 * - Green solid lines between consecutive visited stops
 * - Blue solid lines for remaining `road` legs
 * - Blue dashed lines for remaining `estimated` legs or null geometry (FR-055, NFR-014, AC-019)
 */
export function buildLiveTripRouteLines(trip: LiveTrip, legs: RouteLeg[]): MapRouteLine[] {
  const lines: MapRouteLine[] = [];
  const sortedStops = [...trip.stops].sort((a, b) => a.position - b.position);

  // Completed segment chain between visited stops
  const visitedStops = sortedStops.filter((s) => s.status === 'visited');
  if (visitedStops.length >= 2) {
    lines.push({
      id: 'completed-chain',
      coordinates: visitedStops.map((s) => [s.place.location.lng, s.place.location.lat]),
      source: 'road',
      completed: true,
    });
  }

  const stopByPlaceId = new Map(sortedStops.map((s) => [s.placeId, s]));

  legs.forEach((leg, idx) => {
    const decoded = leg.geometry ? decodePolyline(leg.geometry) : [];
    const fromStop = stopByPlaceId.get(leg.fromPlaceId);
    const toStop = stopByPlaceId.get(leg.toPlaceId);

    let coordinates: [number, number][] = decoded;
    if (coordinates.length < 2 && fromStop && toStop) {
      coordinates = [
        [fromStop.place.location.lng, fromStop.place.location.lat],
        [toStop.place.location.lng, toStop.place.location.lat],
      ];
    }

    if (coordinates.length >= 2) {
      lines.push({
        id: `leg-${idx}-${leg.fromPlaceId}-${leg.toPlaceId}`,
        coordinates,
        source: leg.geometry ? leg.source : 'estimated',
        completed: false,
      });
    }
  });

  // Fallback straight-line dashed preview if `/routes` returned empty while >=2 unresolved stops exist
  if (legs.length === 0) {
    const unresolved = sortedStops.filter(
      (s) => s.status === 'current' || s.status === 'upcoming',
    );
    if (unresolved.length >= 2) {
      lines.push({
        id: 'fallback-unresolved-chain',
        coordinates: unresolved.map((s) => [s.place.location.lng, s.place.location.lat]),
        source: 'estimated',
        completed: false,
      });
    }
  }

  return lines;
}

export function formatDistance(distanceM: number): string {
  if (!Number.isFinite(distanceM) || distanceM < 0) return '—';
  if (distanceM < 1000) {
    return `${Math.round(distanceM)} m`;
  }
  const km = distanceM / 1000;
  const rounded = Number(km.toFixed(1));
  return `${rounded} km`;
}

export function formatDuration(durationS: number): string {
  if (!Number.isFinite(durationS) || durationS < 0) return '—';
  const totalMinutes = Math.max(1, Math.round(durationS / 60));
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins === 0 ? `${hours} hr` : `${hours} hr ${mins} min`;
}

export function formatVisitTime(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return iso.slice(11, 16);
  }
}

export function deriveSceneName(place: PlaceSummary): SceneName {
  const joined = place.categories
    .map((c) => `${c.slug} ${c.name} ${c.groupName}`.toLowerCase())
    .join(' ');
  if (joined.includes('fort') || joined.includes('citadel')) return 'fort';
  if (joined.includes('church') || joined.includes('temple') || joined.includes('chapel')) {
    return 'church';
  }
  if (joined.includes('beach') || joined.includes('coast') || joined.includes('bay')) {
    return 'beach';
  }
  return 'house';
}

/**
 * Resolves a WebSocket URL (`ws://` or `wss://`) from `wsPath` without appending
 * any ticket or location query parameters (API §5.1, BR-019).
 */
export function buildWsUrl(wsPath: string): string {
  if (wsPath.startsWith('ws://') || wsPath.startsWith('wss://')) {
    return wsPath;
  }
  const normalizedPath = wsPath.startsWith('/') ? wsPath : `/${wsPath}`;
  const configured = process.env.NEXT_PUBLIC_API_URL?.trim().replace(/\/+$/, '');
  if (configured) {
    if (configured.startsWith('https://')) {
      return `wss://${configured.slice('https://'.length)}${normalizedPath}`;
    }
    if (configured.startsWith('http://')) {
      return `ws://${configured.slice('http://'.length)}${normalizedPath}`;
    }
  }
  if (typeof window !== 'undefined' && window.location.host) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}${normalizedPath}`;
  }
  return `ws://localhost:3000${normalizedPath}`;
}
