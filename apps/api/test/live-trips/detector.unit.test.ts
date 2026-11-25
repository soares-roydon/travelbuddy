import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DETECTOR_CONFIG,
  evaluateArrival,
  haversineDistanceM,
  type CurrentStopTarget,
} from '../../src/modules/live-trips/detector.js';

describe('Live trip arrival detector (FR-066, BR-012, NFR-027, OI-006)', () => {
  const stopA: CurrentStopTarget = {
    id: 'stop-a',
    location: { lat: 15.492, lng: 73.7736 },
    arrivalRadiusM: null, // defaults to 75 m
  };

  const baseTime = 1_700_000_000_000;

  it('computes Haversine distance accurately in meters', () => {
    const same = haversineDistanceM(stopA.location, stopA.location);
    expect(same).toBe(0);

    // ~111 m per 0.001 degree latitude
    const offset = { lat: stopA.location.lat + 0.001, lng: stopA.location.lng };
    const dist = haversineDistanceM(stopA.location, offset);
    expect(dist).toBeGreaterThan(105);
    expect(dist).toBeLessThan(118);
  });

  it('drops fixes with accuracyM > 50 without altering candidate state', () => {
    const first = evaluateArrival(null, stopA, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 20,
      receivedAt: baseTime,
    });
    expect(first.acceptedFix).toBe(true);
    expect(first.detected).toBe(false);
    expect(first.nextCandidate).toEqual({
      stopId: 'stop-a',
      since: baseTime,
      goodFixes: 1,
    });

    // Bad GPS fix should be dropped and preserve candidate dwell progress
    const inaccurate = evaluateArrival(first.nextCandidate, stopA, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 51,
      receivedAt: baseTime + 70_000,
    });
    expect(inaccurate.acceptedFix).toBe(false);
    expect(inaccurate.detected).toBe(false);
    expect(inaccurate.nextCandidate).toEqual(first.nextCandidate);
  });

  it('requires >= 2 consecutive good fixes AND >= 60s dwell within default 75m radius (AC-012)', () => {
    const fix1 = evaluateArrival(null, stopA, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 15,
      receivedAt: baseTime,
    });
    expect(fix1.detected).toBe(false);
    expect(fix1.nextCandidate?.goodFixes).toBe(1);

    // Second good fix at +59s is still below 60s dwell
    const fix2Early = evaluateArrival(fix1.nextCandidate, stopA, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 15,
      receivedAt: baseTime + 59_000,
    });
    expect(fix2Early.detected).toBe(false);
    expect(fix2Early.nextCandidate?.goodFixes).toBe(2);

    // Fix at +60s triggers arrival and clears candidate
    const fix3 = evaluateArrival(fix2Early.nextCandidate, stopA, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 12,
      receivedAt: baseTime + 60_000,
    });
    expect(fix3.detected).toBe(true);
    expect(fix3.nextCandidate).toBeNull();
  });

  it('respects per-place arrivalRadiusM override', () => {
    const largeBeach: CurrentStopTarget = {
      id: 'stop-beach',
      location: { lat: 15.5553, lng: 73.7517 },
      arrivalRadiusM: 200,
    };

    // ~111m away: outside default 75m, inside 200m override
    const latOffset = largeBeach.location.lat + 0.001;
    const f1 = evaluateArrival(null, largeBeach, {
      lat: latOffset,
      lng: largeBeach.location.lng,
      accuracyM: 10,
      receivedAt: baseTime,
    });
    expect(f1.distanceM).toBeGreaterThan(DEFAULT_DETECTOR_CONFIG.defaultArrivalRadiusM);
    expect(f1.distanceM).toBeLessThan(200);
    expect(f1.nextCandidate).not.toBeNull();

    const f2 = evaluateArrival(f1.nextCandidate, largeBeach, {
      lat: latOffset,
      lng: largeBeach.location.lng,
      accuracyM: 10,
      receivedAt: baseTime + 60_000,
    });
    expect(f2.detected).toBe(true);
  });

  it('resets candidate when moving outside radius or when currentStop changes or is null', () => {
    const f1 = evaluateArrival(null, stopA, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 10,
      receivedAt: baseTime,
    });
    expect(f1.nextCandidate).not.toBeNull();

    // Outside radius (~550m away)
    const outside = evaluateArrival(f1.nextCandidate, stopA, {
      lat: stopA.location.lat + 0.005,
      lng: stopA.location.lng,
      accuracyM: 10,
      receivedAt: baseTime + 65_000,
    });
    expect(outside.detected).toBe(false);
    expect(outside.nextCandidate).toBeNull();

    // Current stop changed
    const stopB: CurrentStopTarget = {
      id: 'stop-b',
      location: stopA.location,
      arrivalRadiusM: 75,
    };
    const switched = evaluateArrival(f1.nextCandidate, stopB, {
      lat: stopB.location.lat,
      lng: stopB.location.lng,
      accuracyM: 10,
      receivedAt: baseTime + 65_000,
    });
    expect(switched.detected).toBe(false);
    expect(switched.nextCandidate).toEqual({
      stopId: 'stop-b',
      since: baseTime + 65_000,
      goodFixes: 1,
    });

    // Null currentStop
    const resolved = evaluateArrival(f1.nextCandidate, null, {
      lat: stopA.location.lat,
      lng: stopA.location.lng,
      accuracyM: 10,
      receivedAt: baseTime + 65_000,
    });
    expect(resolved.detected).toBe(false);
    expect(resolved.nextCandidate).toBeNull();
  });
});
