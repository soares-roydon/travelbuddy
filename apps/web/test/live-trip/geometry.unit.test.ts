import type { LiveTrip } from '@travelbuddy/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildLiveTripRouteLines,
  buildWsUrl,
  decodePolyline,
  deriveSceneName,
  formatDistance,
  formatDuration,
} from '@/features/live-trip/geometry';
import type { RouteLeg } from '@/lib/api';

const PLACE_1 = {
  id: '00000000-0000-4000-8000-000000000101',
  name: 'Reis Magos Fort',
  location: { lat: 15.4945, lng: 73.8091 },
  locality: 'Verem',
  categories: [
    {
      id: '00000000-0000-4000-8000-000000000201',
      slug: 'fort',
      name: 'Fort',
      groupId: '00000000-0000-4000-8000-000000000301',
      groupName: 'Heritage',
    },
  ],
  rating: { travelbuddy: { average: 4.6, count: 40 }, external: null },
  thumbnailUrl: null,
};

const PLACE_2 = {
  ...PLACE_1,
  id: '00000000-0000-4000-8000-000000000102',
  name: 'Fort Aguada',
  location: { lat: 15.4922, lng: 73.7736 },
  locality: 'Candolim',
};

const PLACE_3 = {
  ...PLACE_1,
  id: '00000000-0000-4000-8000-000000000103',
  name: 'Museum of Goa',
  location: { lat: 15.5245, lng: 73.7885 },
  locality: 'Pilerne',
  categories: [
    {
      id: '00000000-0000-4000-8000-000000000202',
      slug: 'museum',
      name: 'Museum',
      groupId: '00000000-0000-4000-8000-000000000302',
      groupName: 'Culture',
    },
  ],
};

const TRIP_FIXTURE: LiveTrip = {
  id: '00000000-0000-4000-8000-000000000010',
  itineraryId: '00000000-0000-4000-8000-000000000020',
  dayNo: 1,
  status: 'active',
  startedAt: '2026-11-26T09:00:00Z',
  endedAt: null,
  currentStopId: '00000000-0000-4000-8000-000000000003',
  allStopsResolved: false,
  version: 3,
  stops: [
    {
      id: '00000000-0000-4000-8000-000000000001',
      placeId: PLACE_1.id,
      place: PLACE_1,
      position: 1,
      status: 'visited',
      visitedAt: '2026-11-26T09:42:00Z',
      visitedBy: 'manual',
    },
    {
      id: '00000000-0000-4000-8000-000000000002',
      placeId: PLACE_2.id,
      place: PLACE_2,
      position: 2,
      status: 'visited',
      visitedAt: '2026-11-26T11:18:00Z',
      visitedBy: 'auto',
    },
    {
      id: '00000000-0000-4000-8000-000000000003',
      placeId: PLACE_3.id,
      place: PLACE_3,
      position: 3,
      status: 'current',
      visitedAt: null,
      visitedBy: null,
    },
  ],
};

describe('Live Trip geometry & URL helpers (FR-055, NFR-014, NFR-030, AC-019)', () => {
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

  afterEach(() => {
    process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
  });

  it('decodes Google encoded polylines and GeoJSON LineStrings into [lng, lat] pairs', () => {
    // Standard Google polyline example: (38.5, -120.2), (40.7, -120.95), (43.252, -126.453)
    const encoded = '_p~iF~ps|U_ulLnnqC_mqNvxq`@';
    const coords = decodePolyline(encoded);
    expect(coords).toHaveLength(3);
    expect(coords[0][0]).toBeCloseTo(-120.2, 4);
    expect(coords[0][1]).toBeCloseTo(38.5, 4);
    expect(coords[2][0]).toBeCloseTo(-126.453, 4);
    expect(coords[2][1]).toBeCloseTo(43.252, 4);

    const geojson = JSON.stringify({
      type: 'LineString',
      coordinates: [
        [73.8091, 15.4945],
        [73.7736, 15.4922],
      ],
    });
    expect(decodePolyline(geojson)).toEqual([
      [73.8091, 15.4945],
      [73.7736, 15.4922],
    ]);
  });

  it('builds completed green lines and dashed fallback lines when route geometry is null (NFR-014, AC-019)', () => {
    const legs: RouteLeg[] = [
      {
        fromPlaceId: PLACE_2.id,
        toPlaceId: PLACE_3.id,
        distanceM: 8900,
        durationS: 840,
        source: 'estimated',
        geometry: null,
      },
    ];

    const lines = buildLiveTripRouteLines(TRIP_FIXTURE, legs);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      id: 'completed-chain',
      completed: true,
    });
    expect(lines[1]).toMatchObject({
      source: 'estimated',
      completed: false,
      coordinates: [
        [PLACE_2.location.lng, PLACE_2.location.lat],
        [PLACE_3.location.lng, PLACE_3.location.lat],
      ],
    });
  });

  it('builds wss:// or ws:// URLs cleanly without appending tickets or coordinates (BR-019, NFR-030)', () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://api.travelbuddy.goa/';
    const wssUrl = buildWsUrl('/v1/live-trips/trip-1/ws');
    expect(wssUrl).toBe('wss://api.travelbuddy.goa/v1/live-trips/trip-1/ws');
    expect(wssUrl).not.toContain('?');

    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:4000';
    expect(buildWsUrl('/v1/live-trips/trip-1/ws')).toBe(
      'ws://localhost:4000/v1/live-trips/trip-1/ws',
    );
  });

  it('formats distances, durations, and scene fallbacks', () => {
    expect(formatDistance(450)).toBe('450 m');
    expect(formatDistance(8940)).toBe('8.9 km');
    expect(formatDuration(840)).toBe('14 min');
    expect(formatDuration(3900)).toBe('1 hr 5 min');
    expect(deriveSceneName(PLACE_1)).toBe('fort');
    expect(deriveSceneName(PLACE_3)).toBe('house');
  });
});
