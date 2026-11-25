import type { Coordinates } from '@travelbuddy/contracts';

// FR-066, BR-012, NFR-027, OI-006, API §5.4 — Pure arrival detection (zero I/O)

export const DEFAULT_ARRIVAL_RADIUS_M = 75;
export const DEFAULT_ACCURACY_LIMIT_M = 50;
export const DEFAULT_DWELL_MS = 60_000;
export const DEFAULT_MIN_GOOD_FIXES = 2;

export interface DetectorConfig {
  defaultArrivalRadiusM: number;
  accuracyLimitM: number;
  dwellMs: number;
  minGoodFixes: number;
}

export const DEFAULT_DETECTOR_CONFIG: DetectorConfig = {
  defaultArrivalRadiusM: DEFAULT_ARRIVAL_RADIUS_M,
  accuracyLimitM: DEFAULT_ACCURACY_LIMIT_M,
  dwellMs: DEFAULT_DWELL_MS,
  minGoodFixes: DEFAULT_MIN_GOOD_FIXES,
};

export interface ArrivalCandidate {
  stopId: string;
  since: number;
  goodFixes: number;
}

export interface DetectorFix {
  lat: number;
  lng: number;
  accuracyM: number;
  receivedAt: number;
}

export interface CurrentStopTarget {
  id: string;
  location: Coordinates;
  arrivalRadiusM: number | null;
}

export interface ArrivalEvaluationResult {
  nextCandidate: ArrivalCandidate | null;
  detected: boolean;
  acceptedFix: boolean;
  distanceM: number | null;
}

const EARTH_RADIUS_M = 6_371_000;

/**
 * Computes spherical great-circle (Haversine) distance in meters between two WGS84 points.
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

/**
 * Evaluates whether a streamed GPS fix satisfies proximity, accuracy, consecutive good fixes,
 * and dwell-time conditions for automatic arrival at the current stop (FR-066, BR-012, API §5.4).
 */
export function evaluateArrival(
  candidate: ArrivalCandidate | null,
  currentStop: CurrentStopTarget | null,
  fix: DetectorFix,
  config: DetectorConfig = DEFAULT_DETECTOR_CONFIG,
): ArrivalEvaluationResult {
  if (fix.accuracyM > config.accuracyLimitM) {
    return {
      nextCandidate: candidate,
      detected: false,
      acceptedFix: false,
      distanceM: null,
    };
  }

  if (!currentStop) {
    return {
      nextCandidate: null,
      detected: false,
      acceptedFix: true,
      distanceM: null,
    };
  }

  const distanceM = haversineDistanceM(fix, currentStop.location);
  const effectiveRadiusM = currentStop.arrivalRadiusM ?? config.defaultArrivalRadiusM;

  if (distanceM > effectiveRadiusM) {
    return {
      nextCandidate: null,
      detected: false,
      acceptedFix: true,
      distanceM,
    };
  }

  const isSameStop = candidate !== null && candidate.stopId === currentStop.id;
  const since = isSameStop ? candidate.since : fix.receivedAt;
  const goodFixes = isSameStop ? candidate.goodFixes + 1 : 1;
  const dwelledMs = fix.receivedAt - since;

  if (goodFixes >= config.minGoodFixes && dwelledMs >= config.dwellMs) {
    return {
      nextCandidate: null,
      detected: true,
      acceptedFix: true,
      distanceM,
    };
  }

  return {
    nextCandidate: {
      stopId: currentStop.id,
      since,
      goodFixes,
    },
    detected: false,
    acceptedFix: true,
    distanceM,
  };
}
