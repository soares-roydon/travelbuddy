import { describe, expect, it, vi } from 'vitest';
import type { Coordinates, Pick, PlaceSummary } from '@travelbuddy/contracts';
import type { RoutingAdapter } from '../../src/plugins/routing.js';
import {
  DEFAULT_SCORING_WEIGHTS,
  evaluatePickMatch,
  resolveScoringWeights,
  scorePlace,
  type ScoreablePlace,
  type TaxonomyNameLookup,
} from '../../src/shared/scorer.js';
import {
  estimateRouteLeg,
  haversineDistanceM,
  routeWithFallback,
} from '../../src/shared/routing-adapter.js';
import {
  addDaysIsoDate,
  buildItineraryDraft,
  checkOpeningHoursWarnings,
  clusterIntoDays,
  DEFAULT_GOA_BOUNDS,
  isWithinBounds,
  orderDayStops,
  planItineraryClusters,
  selectCandidates,
  START_NODE_KEY,
  type MatrixLeg,
  type OpeningHours,
  type TravelTimeMatrix,
} from '../../src/modules/itineraries/engine/index.js';

const GROUP_NATURE = '11111111-1111-4111-8111-111111111111';
const GROUP_HIST = '22222222-2222-4222-8222-222222222222';
const INT_WILDLIFE = 'aaaa1111-1111-4111-8111-111111111111';
const INT_BEACH = 'aaaa2222-2222-4222-8222-222222222222';
const INT_FORT = 'bbbb1111-1111-4111-8111-111111111111';

const LOOKUP: TaxonomyNameLookup = {
  groupNamesById: new Map([
    [GROUP_NATURE, 'Nature'],
    [GROUP_HIST, 'Historical'],
  ]),
  interestNamesById: new Map([
    [INT_WILDLIFE, 'Wildlife Sanctuary'],
    [INT_BEACH, 'Beach'],
    [INT_FORT, 'Fort'],
  ]),
};

function makePlace(opts: {
  id: string;
  name: string;
  lat: number;
  lng: number;
  groupId: string;
  groupName: string;
  typeSlug: string;
  interestIds: string[];
  extAvg?: number;
  extCount?: number;
  tbAvg?: number | null;
  tbCount?: number;
  straightLineM?: number;
}): ScoreablePlace {
  const place: PlaceSummary = {
    id: opts.id,
    name: opts.name,
    location: { lat: opts.lat, lng: opts.lng },
    locality: 'Goa',
    categories: [
      {
        id: opts.id,
        slug: opts.typeSlug,
        name: opts.typeSlug,
        groupId: opts.groupId,
        groupName: opts.groupName,
      },
    ],
    rating: {
      travelbuddy: { average: opts.tbAvg ?? null, count: opts.tbCount ?? 0 },
      external:
        opts.extAvg !== undefined
          ? {
              average: opts.extAvg,
              count: opts.extCount ?? 100,
              source: 'google',
              asOf: '2026-01-15',
            }
          : null,
    },
    thumbnailUrl: null,
    straightLineM: opts.straightLineM,
  };

  return {
    place,
    interestIds: opts.interestIds,
    groupIds: [opts.groupId],
  };
}

describe('Itinerary engine & shared scorer unit tests (FR-024, FR-031..040, FR-100..103, NFR-014, AC-005..009, AC-021)', () => {
  it('resolves scoring_config overrides on top of Appendix B defaults', () => {
    const weights = resolveScoringWeights([
      { key: 'w_s', value: '0.55' },
      { key: 'w_b', value: 0.05 },
      { key: 'group_only_max_share', value: '0.20' },
      { key: 'unknown_key', value: '999' },
      { key: 'w_r', value: 'not-a-number' },
    ]);

    expect(weights.w_s).toBe(0.55);
    expect(weights.w_b).toBe(0.05);
    expect(weights.w_r).toBe(DEFAULT_SCORING_WEIGHTS.w_r);
    expect(weights.group_only_max_share).toBe(0.20);
  });

  it('FR-024, BR-006, BR-007, AC-005: ranks selected wildlife interest above group-only beach', () => {
    const wildlife = makePlace({
      id: '00000000-0000-4000-8000-000000000001',
      name: 'Mollem Sanctuary',
      lat: 15.37,
      lng: 74.22,
      groupId: GROUP_NATURE,
      groupName: 'Nature',
      typeSlug: 'wildlife_sanctuary',
      interestIds: [INT_WILDLIFE],
      extAvg: 4.4,
      extCount: 300,
    });
    const beach = makePlace({
      id: '00000000-0000-4000-8000-000000000002',
      name: 'Baga Beach',
      lat: 15.55,
      lng: 73.75,
      groupId: GROUP_NATURE,
      groupName: 'Nature',
      typeSlug: 'beach',
      interestIds: [INT_BEACH],
      extAvg: 4.9,
      extCount: 5000,
    });

    const picks: Pick[] = [{ groupId: GROUP_NATURE, interestIds: [INT_WILDLIFE] }];
    const scoredW = scorePlace(wildlife, picks, DEFAULT_SCORING_WEIGHTS, 5000, LOOKUP);
    const scoredB = scorePlace(beach, picks, DEFAULT_SCORING_WEIGHTS, 5000, LOOKUP);

    expect(scoredW.isGroupOnlyFiller).toBe(false);
    expect(scoredW.reason.kind).toBe('interest');
    expect(scoredW.reason.matchedInterestIds).toEqual([INT_WILDLIFE]);
    expect(scoredB.isGroupOnlyFiller).toBe(true);
    expect(scoredB.reason.kind).toBe('group_only');
    expect(scoredW.score).toBeGreaterThan(scoredB.score);
  });

  it('FR-100, AC-021: empty interestIds in a pick counts every place in group at 60% of interest weight', () => {
    const fort = makePlace({
      id: '00000000-0000-4000-8000-000000000003',
      name: 'Fort Aguada',
      lat: 15.49,
      lng: 73.77,
      groupId: GROUP_HIST,
      groupName: 'Historical',
      typeSlug: 'fort',
      interestIds: [INT_FORT],
    });
    const picks: Pick[] = [{ groupId: GROUP_HIST, interestIds: [] }];

    const match = evaluatePickMatch(
      fort,
      picks,
      LOOKUP,
      DEFAULT_SCORING_WEIGHTS.group_only_interest_factor,
    );
    expect(match.S).toBeCloseTo(0.60, 6);
    expect(match.B).toBe(1);
    expect(match.isGroupOnlyFiller).toBe(false);
    expect(match.reason.kind).toBe('all_in_group');
    expect(match.reason.label).toContain('Historical');
  });

  it('FR-101, AC-005: caps group-only fillers at 25% of selected stops and emits warnings', () => {
    const candidates: ScoreablePlace[] = [
      makePlace({
        id: '00000000-0000-4000-8000-000000000010',
        name: 'Wildlife 1',
        lat: 15.2,
        lng: 74.1,
        groupId: GROUP_NATURE,
        groupName: 'Nature',
        typeSlug: 'wildlife_sanctuary',
        interestIds: [INT_WILDLIFE],
        extAvg: 4.5,
        extCount: 100,
      }),
      makePlace({
        id: '00000000-0000-4000-8000-000000000011',
        name: 'Wildlife 2',
        lat: 15.21,
        lng: 74.11,
        groupId: GROUP_NATURE,
        groupName: 'Nature',
        typeSlug: 'wildlife_sanctuary',
        interestIds: [INT_WILDLIFE],
        extAvg: 4.5,
        extCount: 100,
      }),
      makePlace({
        id: '00000000-0000-4000-8000-000000000012',
        name: 'Wildlife 3',
        lat: 15.22,
        lng: 74.12,
        groupId: GROUP_NATURE,
        groupName: 'Nature',
        typeSlug: 'wildlife_sanctuary',
        interestIds: [INT_WILDLIFE],
        extAvg: 4.5,
        extCount: 100,
      }),
      makePlace({
        id: '00000000-0000-4000-8000-000000000013',
        name: 'Beach Filler 1',
        lat: 15.23,
        lng: 74.13,
        groupId: GROUP_NATURE,
        groupName: 'Nature',
        typeSlug: 'beach',
        interestIds: [INT_BEACH],
        extAvg: 4.9,
        extCount: 1000,
      }),
      makePlace({
        id: '00000000-0000-4000-8000-000000000014',
        name: 'Beach Filler 2',
        lat: 15.24,
        lng: 74.14,
        groupId: GROUP_NATURE,
        groupName: 'Nature',
        typeSlug: 'beach',
        interestIds: [INT_BEACH],
        extAvg: 4.9,
        extCount: 1000,
      }),
    ];

    const picks: Pick[] = [{ groupId: GROUP_NATURE, interestIds: [INT_WILDLIFE] }];
    const result = selectCandidates(
      candidates,
      picks,
      DEFAULT_SCORING_WEIGHTS,
      1000,
      LOOKUP,
      4,
    );

    expect(result.selected).toHaveLength(4);
    const fillerCount = result.selected.filter((s) => s.isGroupOnlyFiller).length;
    expect(fillerCount).toBe(1); // 1/4 = 25%
    expect(result.warnings.some((w) => w.code === 'group_only_fillers_used')).toBe(true);
  });

  it('FR-101, BR-018: returns 0 stops when only group-only fillers exist and no primary match exists', () => {
    const onlyFiller = [
      makePlace({
        id: '00000000-0000-4000-8000-000000000015',
        name: 'Beach Only',
        lat: 15.2,
        lng: 74.1,
        groupId: GROUP_NATURE,
        groupName: 'Nature',
        typeSlug: 'beach',
        interestIds: [INT_BEACH],
      }),
    ];
    const picks: Pick[] = [{ groupId: GROUP_NATURE, interestIds: [INT_WILDLIFE] }];
    const result = selectCandidates(
      onlyFiller,
      picks,
      DEFAULT_SCORING_WEIGHTS,
      100,
      LOOKUP,
      4,
    );
    expect(result.selected).toHaveLength(0);
  });

  it('FR-037, FR-038, AC-009: 2-opt improves suboptimal nearest-neighbour tour order', () => {
    const makeScored = (id: string, lat: number, lng: number) =>
      scorePlace(
        makePlace({
          id,
          name: id,
          lat,
          lng,
          groupId: GROUP_HIST,
          groupName: 'Historical',
          typeSlug: 'fort',
          interestIds: [INT_FORT],
        }),
        [{ groupId: GROUP_HIST, interestIds: [INT_FORT] }],
        DEFAULT_SCORING_WEIGHTS,
        10,
        LOOKUP,
      );

    const a = makeScored('00000000-0000-4000-8000-0000000000a1', 15.2, 74.1);
    const b = makeScored('00000000-0000-4000-8000-0000000000b2', 15.2, 74.2);
    const c = makeScored('00000000-0000-4000-8000-0000000000c3', 15.2, 74.3);

    // Crafted durations where NN picks A -> B -> C (10 + 100 + 20 = 130)
    // while 2-opt reverses [B, C] -> A -> C -> B (10 + 15 + 20 = 45)
    const durations = new Map<string, number>([
      [`${START_NODE_KEY}->${a.candidate.place.id}`, 10],
      [`${START_NODE_KEY}->${b.candidate.place.id}`, 50],
      [`${START_NODE_KEY}->${c.candidate.place.id}`, 60],
      [`${a.candidate.place.id}->${b.candidate.place.id}`, 100],
      [`${a.candidate.place.id}->${c.candidate.place.id}`, 15],
      [`${b.candidate.place.id}->${a.candidate.place.id}`, 100],
      [`${b.candidate.place.id}->${c.candidate.place.id}`, 20],
      [`${c.candidate.place.id}->${a.candidate.place.id}`, 15],
      [`${c.candidate.place.id}->${b.candidate.place.id}`, 20],
    ]);

    const matrix: TravelTimeMatrix = {
      getLeg(fromKey, toKey): MatrixLeg {
        const d = durations.get(`${fromKey}->${toKey}`) ?? 999;
        return { distanceM: d * 10, durationS: d, source: 'road' };
      },
    };

    const ordered = orderDayStops([a, b, c], matrix);
    expect(ordered.map((s) => s.place.id)).toEqual([
      a.candidate.place.id,
      c.candidate.place.id,
      b.candidate.place.id,
    ]);
    expect(ordered[0]!.legToNext?.durationS).toBe(15);
    expect(ordered[1]!.legToNext?.durationS).toBe(20);
    expect(ordered[2]!.legToNext).toBeNull();
  });

  it('AC-007: clusters multi-day stops evenly across days with sequential UTC dates', () => {
    const start: Coordinates = { lat: 15.49, lng: 73.82 };
    const places = [
      makePlace({ id: '00000000-0000-4000-8000-000000000101', name: 'N1', lat: 15.58, lng: 73.75, groupId: GROUP_HIST, groupName: 'Historical', typeSlug: 'fort', interestIds: [INT_FORT] }),
      makePlace({ id: '00000000-0000-4000-8000-000000000102', name: 'N2', lat: 15.59, lng: 73.74, groupId: GROUP_HIST, groupName: 'Historical', typeSlug: 'fort', interestIds: [INT_FORT] }),
      makePlace({ id: '00000000-0000-4000-8000-000000000103', name: 'N3', lat: 15.57, lng: 73.76, groupId: GROUP_HIST, groupName: 'Historical', typeSlug: 'fort', interestIds: [INT_FORT] }),
      makePlace({ id: '00000000-0000-4000-8000-000000000201', name: 'S1', lat: 15.02, lng: 74.02, groupId: GROUP_HIST, groupName: 'Historical', typeSlug: 'fort', interestIds: [INT_FORT] }),
      makePlace({ id: '00000000-0000-4000-8000-000000000202', name: 'S2', lat: 15.03, lng: 74.03, groupId: GROUP_HIST, groupName: 'Historical', typeSlug: 'fort', interestIds: [INT_FORT] }),
      makePlace({ id: '00000000-0000-4000-8000-000000000203', name: 'S3', lat: 15.01, lng: 74.01, groupId: GROUP_HIST, groupName: 'Historical', typeSlug: 'fort', interestIds: [INT_FORT] }),
    ].map((c) =>
      scorePlace(c, [{ groupId: GROUP_HIST, interestIds: [INT_FORT] }], DEFAULT_SCORING_WEIGHTS, 10, LOOKUP),
    );

    const clusters = clusterIntoDays(places, start, 2, '2026-12-31');
    expect(clusters).toHaveLength(2);
    expect(clusters[0]!.dayNo).toBe(1);
    expect(clusters[0]!.date).toBe('2026-12-31');
    expect(clusters[1]!.dayNo).toBe(2);
    expect(clusters[1]!.date).toBe('2027-01-01');
    expect(clusters[0]!.stops).toHaveLength(3);
    expect(clusters[1]!.stops).toHaveLength(3);
  });

  it('OI-005: emits outside_opening_hours warning when a stop falls on a closed weekday', () => {
    const wednesdayOnlyMarket = makePlace({
      id: '00000000-0000-4000-8000-000000000301',
      name: 'Anjuna Flea Market',
      lat: 15.57,
      lng: 73.74,
      groupId: GROUP_HIST,
      groupName: 'Historical',
      typeSlug: 'flea_market',
      interestIds: [INT_FORT],
    });
    const hoursMap = new Map<string, OpeningHours | null>([
      [wednesdayOnlyMarket.place.id, { periods: [{ day: 3, opens: '09:00', closes: '18:00' }] }],
    ]);

    // 2026-11-23 is a Monday (day 1)
    const input = {
      request: {
        start: { lat: 15.5, lng: 73.8 },
        startDate: '2026-11-23',
        days: 1,
        radiusM: 20000,
        picks: [{ groupId: GROUP_HIST, interestIds: [INT_FORT] }],
        stopsPerDay: 3,
      },
      candidates: [wednesdayOnlyMarket],
      weights: DEFAULT_SCORING_WEIGHTS,
      vMax: 10,
      lookup: LOOKUP,
      openingHoursByPlaceId: hoursMap,
    };

    const { clusters, selectionWarnings } = planItineraryClusters(input);
    const matrixMap = new Map<number, TravelTimeMatrix>([
      [
        1,
        {
          getLeg: () => ({ distanceM: 5000, durationS: 600, source: 'road' }),
        },
      ],
    ]);

    const draft = buildItineraryDraft(input, clusters, matrixMap, selectionWarnings, false);
    expect(draft.warnings.some((w) => w.code === 'outside_opening_hours')).toBe(true);
    expect(draft.warnings.some((w) => w.code === 'fewer_places_than_requested')).toBe(true);
  });

  it('validates Goa service area bounds and date helpers', () => {
    expect(isWithinBounds({ lat: 15.49, lng: 73.82 }, DEFAULT_GOA_BOUNDS)).toBe(true);
    expect(isWithinBounds({ lat: 19.07, lng: 72.87 }, DEFAULT_GOA_BOUNDS)).toBe(false);
    expect(addDaysIsoDate('2026-02-28', 1)).toBe('2026-03-01');
  });

  it('NFR-014: routing fallback handles adapter rejection and timeout without throwing', async () => {
    const a: Coordinates = { lat: 15.492, lng: 73.7736 };
    const b: Coordinates = { lat: 15.5553, lng: 73.7517 };

    const expectedStraight = haversineDistanceM(a, b);
    const expectedFallback = estimateRouteLeg(a, b);
    expect(expectedFallback.distanceM).toBeCloseTo(expectedStraight * 1.4, 1);
    expect(expectedFallback.source).toBe('estimated');
    expect(expectedFallback.geometry).toBeNull();

    const failingAdapter: RoutingAdapter = {
      directions: vi.fn().mockRejectedValue(new Error('routing down')),
    };
    const errRes = await routeWithFallback(failingAdapter, a, b, 100);
    expect(errRes.source).toBe('estimated');
    expect(errRes.geometry).toBeNull();

    const slowAdapter: RoutingAdapter = {
      directions: () => new Promise(() => {}),
    };
    const timeoutRes = await routeWithFallback(slowAdapter, a, b, 30);
    expect(timeoutRes.source).toBe('estimated');
    expect(timeoutRes.geometry).toBeNull();
  });
});
