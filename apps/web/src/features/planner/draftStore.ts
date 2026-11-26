import type {
  Coordinates,
  Itinerary,
  ItineraryDraft,
  ItineraryInput,
  Pick as TaxonomyPick,
  PlaceSummary,
  StopReason,
  Taxonomy,
} from '@travelbuddy/contracts';
import { ApiError, isApiError, type RouteLeg } from '@/lib/api';
import type { MapRouteLine } from '@/components/map/MapView';

type TaxonomyGroup = Taxonomy['groups'][number];

// ============================================================================
// In-Memory Draft Store (NFR-032: never persisted to localStorage/sessionStorage)
// ============================================================================

let currentDraft: ItineraryDraft | null = null;
let cachedTaxonomy: Taxonomy | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function getPlannerDraft(): ItineraryDraft | null {
  return currentDraft;
}

export function setPlannerDraft(draft: ItineraryDraft | null): void {
  currentDraft = draft;
  notifyListeners();
}

export function clearPlannerDraft(): void {
  currentDraft = null;
  notifyListeners();
}

export function subscribePlannerDraft(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedTaxonomy(): Taxonomy | null {
  return cachedTaxonomy;
}

export function setCachedTaxonomy(taxonomy: Taxonomy | null): void {
  cachedTaxonomy = taxonomy;
}

// ============================================================================
// Formatting & Conversion Helpers
// ============================================================================

export const GOA_PRESET_STARTS: ReadonlyArray<{
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
}> = [
  { label: 'Panaji', subtitle: 'Capital city · North-Central Goa', lat: 15.4909, lng: 73.8278 },
  { label: 'Candolim', subtitle: 'North Goa coast', lat: 15.518, lng: 73.7626 },
  { label: 'Mapusa', subtitle: 'North Goa market hub', lat: 15.5915, lng: 73.809 },
  { label: 'Margao', subtitle: 'South Goa hub', lat: 15.2832, lng: 73.9862 },
  { label: 'Palolem', subtitle: 'South Goa coast', lat: 15.01, lng: 74.0232 },
];

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return isoDate;
  }
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
}

export function addDaysToIsoDate(isoDate: string, daysToAdd: number): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return isoDate;
  }
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year!, month! - 1, day! + daysToAdd));
  return date.toISOString().slice(0, 10);
}

export function formatDateRange(startDate: string, dayCount: number): string {
  if (dayCount <= 1) {
    return formatShortDate(startDate);
  }
  const endDate = addDaysToIsoDate(startDate, dayCount - 1);
  return `${formatShortDate(startDate)} to ${formatShortDate(endDate)}`;
}

export function formatDateTimeShort(isoDateTime: string): string {
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) {
    return isoDateTime;
  }
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatTimeOnly(isoDateTime: string): string {
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) {
    return isoDateTime;
  }
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatDurationBetween(startIso: string, endIso: string | null): string {
  if (!endIso) return 'In progress';
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return '—';
  }
  const totalMinutes = Math.round((endMs - startMs) / 60000);
  if (totalMinutes < 60) {
    return `${Math.max(1, totalMinutes)} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function formatDistanceKm(meters: number): string {
  const km = meters / 1000;
  if (km < 10) {
    return `${km.toFixed(1)} km`;
  }
  return `${Math.round(km)} km`;
}

export function formatLegDurationMin(seconds: number): number {
  return Math.max(1, Math.round(seconds / 60));
}

export function getDefaultStartDate(): string {
  const tomorrow = new Date(Date.now() + 86400_000);
  return tomorrow.toISOString().slice(0, 10);
}

export interface PickChipItem {
  key: string;
  label: string;
  groupOnly: boolean;
}

/**
 * Resolves stored Picks (groupId + interestIds) into display labels (FR-102, AC-024).
 */
export function resolvePickChips(picks: TaxonomyPick[], taxonomy: Taxonomy | null): PickChipItem[] {
  if (!taxonomy) {
    return picks.map((pick, idx) => ({
      key: `${pick.groupId}-${idx}`,
      label: pick.interestIds.length > 0 ? `Selected interests (${pick.interestIds.length})` : 'Any in group',
      groupOnly: pick.interestIds.length === 0,
    }));
  }

  const groupMap = new Map<string, TaxonomyGroup>();
  for (const g of taxonomy.groups) {
    groupMap.set(g.id, g);
  }

  const chips: PickChipItem[] = [];
  for (const pick of picks) {
    const group = groupMap.get(pick.groupId);
    const groupName = group?.name ?? 'Category';
    if (pick.interestIds.length === 0) {
      chips.push({
        key: `g-${pick.groupId}`,
        label: groupName,
        groupOnly: true,
      });
      continue;
    }

    const interestMap = new Map(group?.interests.map((i) => [i.id, i.name]) ?? []);
    for (const interestId of pick.interestIds) {
      const interestName = interestMap.get(interestId);
      chips.push({
        key: `i-${pick.groupId}-${interestId}`,
        label: interestName ? `${groupName} › ${interestName}` : groupName,
        groupOnly: false,
      });
    }
  }
  return chips;
}

/**
 * Decodes Google/OSRM encoded polyline5 string (or GeoJSON string) into [lng, lat] pairs.
 */
export function decodeEncodedPolyline(encoded: string, precision = 5): [number, number][] {
  const factor = Math.pow(10, precision);
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    do {
      if (index >= encoded.length) return coords;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    result = 0;
    shift = 0;
    do {
      if (index >= encoded.length) return coords;
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    coords.push([lng / factor, lat / factor]);
  }

  return coords;
}

export function decodeRouteGeometry(
  geometry: string | null,
  from: Coordinates,
  to: Coordinates,
): [number, number][] {
  if (geometry && geometry.trim().length > 0) {
    const trimmed = geometry.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as { coordinates?: unknown };
        if (Array.isArray(parsed.coordinates) && parsed.coordinates.length >= 2) {
          const valid = parsed.coordinates.filter(
            (pt): pt is [number, number] =>
              Array.isArray(pt) &&
              pt.length >= 2 &&
              typeof pt[0] === 'number' &&
              typeof pt[1] === 'number',
          );
          if (valid.length >= 2) return valid;
        }
      } catch {
        // Fall through to straight-line fallback
      }
    } else {
      const decoded = decodeEncodedPolyline(trimmed);
      if (decoded.length >= 2) {
        return decoded;
      }
    }
  }
  return [
    [from.lng, from.lat],
    [to.lng, to.lat],
  ];
}

export function buildMapRoutesFromLegs(
  legs: RouteLeg[],
  placeCoordsById: Map<string, Coordinates>,
  dayNo: number,
): MapRouteLine[] {
  const routes: MapRouteLine[] = [];
  legs.forEach((leg, index) => {
    const from = placeCoordsById.get(leg.fromPlaceId);
    const to = placeCoordsById.get(leg.toPlaceId);
    if (!from || !to) return;
    routes.push({
      id: `day-${dayNo}-leg-${index}`,
      coordinates: decodeRouteGeometry(leg.geometry, from, to),
      source: leg.source,
    });
  });
  return routes;
}

export function buildItineraryInput(
  source: PickSourceItinerary,
  overrideTitle?: string | null,
): ItineraryInput {
  const trimmedTitle = (overrideTitle !== undefined ? overrideTitle : source.title)?.trim();
  return {
    ...(trimmedTitle ? { title: trimmedTitle.slice(0, 80) } : {}),
    start: source.start,
    startDate: source.startDate,
    radiusM: source.radiusM,
    picks: source.picks,
    days: source.days.map((day) => ({
      dayNo: day.dayNo,
      stops: day.stops.map((stop) => ({
        placeId: stop.place.id,
        plannedMinutes: stop.plannedMinutes ?? null,
      })),
    })),
  };
}

type PickSourceItinerary = {
  title: Itinerary['title'] | ItineraryDraft['title'];
  start: Itinerary['start'];
  startDate: Itinerary['startDate'];
  radiusM: Itinerary['radiusM'];
  picks: TaxonomyPick[];
  days: Itinerary['days'] | ItineraryDraft['days'];
};

export function createManualStop(place: PlaceSummary, position: number) {
  const primaryCategory = place.categories[0];
  const reason: StopReason = {
    kind: 'manual',
    matchedInterestIds: [],
    groupId: primaryCategory?.groupId ?? null,
    label: 'Added manually',
  };
  return {
    id: null,
    position,
    place,
    plannedMinutes: 45,
    reason,
    legToNext: null,
  };
}

export function normalizeStopPositions<T extends { position: number; legToNext: unknown }>(
  stops: T[],
): T[] {
  return stops.map((stop, idx) => ({
    ...stop,
    position: idx + 1,
    // Reordering or moving stops invalidates cached inter-stop legs until recalculated
    legToNext: idx === stops.length - 1 ? null : stop.legToNext,
  }));
}

export function formatPrimaryCategory(place: PlaceSummary): string {
  return place.categories[0]?.name ?? 'Place';
}

export function formatPlaceSubtitle(place: PlaceSummary): string {
  const cat = formatPrimaryCategory(place);
  return place.locality ? `${cat} · ${place.locality}` : cat;
}

export function computeDayTotalDistanceM(
  stops: Array<{ legToNext: { distanceM: number } | null }>,
  routeLegs?: RouteLeg[],
): number {
  if (routeLegs && routeLegs.length > 0) {
    return routeLegs.reduce((sum, leg) => sum + leg.distanceM, 0);
  }
  return stops.reduce((sum, stop) => sum + (stop.legToNext?.distanceM ?? 0), 0);
}

export function formatApiErrorMessage(err: unknown, fallback: string): string {
  if (isApiError(err)) {
    if (err.code === 'rate_limited') {
      return 'Too many requests right now. Please wait a moment and try again.';
    }
    if (err.code === 'validation_failed' && err.errors && err.errors.length > 0) {
      return err.errors.map((item) => item.message).join(' ');
    }
    return err.detail || err.title || fallback;
  }
  if (err instanceof ApiError) {
    return err.detail || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
