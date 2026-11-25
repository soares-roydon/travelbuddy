import { describe, expect, it } from 'vitest';
import {
  rankAlternatives,
  type AlternativeCandidate,
} from '../../src/modules/alternatives/scorer.js';

function makeCandidate(opts: {
  id: string;
  name: string;
  straightLineM: number;
  interests?: Array<{ id: string; name: string; groupId: string }>;
  groups?: Array<{ id: string; name: string }>;
  ratingAvg?: number;
  ratingCount?: number;
}): AlternativeCandidate {
  return {
    place: {
      id: opts.id,
      name: opts.name,
      location: { lat: 15.5, lng: 73.8 },
      locality: 'Panaji',
      categories: [],
      rating: {
        travelbuddy: { average: null, count: 0 },
        external:
          opts.ratingAvg !== undefined
            ? {
                average: opts.ratingAvg,
                count: opts.ratingCount ?? 100,
                source: 'google',
                asOf: '2026-01-15',
              }
            : null,
      },
      thumbnailUrl: null,
    },
    straightLineM: opts.straightLineM,
    interests: opts.interests ?? [],
    groups: opts.groups ?? [],
  };
}

describe('Alternatives scorer (FR-077, FR-078, FR-100, SRS Appendix B)', () => {
  const natureGroupId = '11111111-1111-4111-8111-111111111111';
  const wildlifeInterestId = '22222222-2222-4222-8222-222222222222';
  const historyGroupId = '33333333-3333-4333-8333-333333333333';

  it('ranks specific interest match above group-only candidate (FR-077)', () => {
    const beachGroupOnly = makeCandidate({
      id: 'aaaa0000-0000-4000-8000-000000000001',
      name: 'Nearby Beach',
      straightLineM: 400,
      groups: [{ id: natureGroupId, name: 'Nature' }],
      ratingAvg: 4.5,
      ratingCount: 200,
    });
    const wildlifeMatch = makeCandidate({
      id: 'aaaa0000-0000-4000-8000-000000000002',
      name: 'Wildlife Reserve',
      straightLineM: 1200,
      interests: [{ id: wildlifeInterestId, name: 'Wildlife Sanctuary', groupId: natureGroupId }],
      groups: [{ id: natureGroupId, name: 'Nature' }],
      ratingAvg: 4.5,
      ratingCount: 200,
    });

    const ranked = rankAlternatives([beachGroupOnly, wildlifeMatch], {
      picks: [{ groupId: natureGroupId, interestIds: [wildlifeInterestId] }],
      maxStraightLineM: 5000,
      limit: 10,
    });

    expect(ranked[0]?.place.id).toBe(wildlifeMatch.place.id);
    expect(ranked[0]?.reason.kind).toBe('alternative');
    expect(ranked[0]?.reason.matchedInterestIds).toEqual([wildlifeInterestId]);
    expect(ranked[0]?.score).toBeGreaterThan(ranked[1]!.score);
  });

  it('gives 60% interest weight to a group picked with no specific interests (FR-100)', () => {
    const emptyInterestGroupMatch = makeCandidate({
      id: 'bbbb0000-0000-4000-8000-000000000001',
      name: 'Old Fort',
      straightLineM: 1000,
      groups: [{ id: historyGroupId, name: 'Historical' }],
      ratingAvg: 4.4,
      ratingCount: 100,
    });
    const nonMatchingPlace = makeCandidate({
      id: 'bbbb0000-0000-4000-8000-000000000002',
      name: 'Unrelated Spot',
      straightLineM: 1000,
      groups: [{ id: natureGroupId, name: 'Nature' }],
      ratingAvg: 4.4,
      ratingCount: 100,
    });

    const ranked = rankAlternatives([nonMatchingPlace, emptyInterestGroupMatch], {
      picks: [{ groupId: historyGroupId, interestIds: [] }],
      maxStraightLineM: 5000,
      limit: 10,
    });

    expect(ranked[0]?.place.id).toBe(emptyInterestGroupMatch.place.id);
    expect(ranked[0]?.score - ranked[1]!.score).toBeCloseTo(0.45 * 0.6 + 0.10, 5);
  });

  it('respects proximity when relevance and ratings are equal (FR-078)', () => {
    const far = makeCandidate({
      id: 'cccc0000-0000-4000-8000-000000000001',
      name: 'Far Sanctuary',
      straightLineM: 4000,
      interests: [{ id: wildlifeInterestId, name: 'Wildlife Sanctuary', groupId: natureGroupId }],
      groups: [{ id: natureGroupId, name: 'Nature' }],
      ratingAvg: 4.5,
      ratingCount: 150,
    });
    const close = makeCandidate({
      id: 'cccc0000-0000-4000-8000-000000000002',
      name: 'Close Sanctuary',
      straightLineM: 500,
      interests: [{ id: wildlifeInterestId, name: 'Wildlife Sanctuary', groupId: natureGroupId }],
      groups: [{ id: natureGroupId, name: 'Nature' }],
      ratingAvg: 4.5,
      ratingCount: 150,
    });

    const ranked = rankAlternatives([far, close], {
      picks: [{ groupId: natureGroupId, interestIds: [wildlifeInterestId] }],
      maxStraightLineM: 5000,
      limit: 10,
    });

    expect(ranked[0]?.place.id).toBe(close.place.id);
  });
});
