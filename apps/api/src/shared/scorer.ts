import type { Pick, PlaceSummary, StopReason } from '@travelbuddy/contracts';

/** Configuration weights loaded from `scoring_config` (SRS Appendix B). */
export interface ScoringWeights {
  w_s: number;
  w_b: number;
  w_r: number;
  w_v: number;
  w_t: number;
  group_only_interest_factor: number;
  group_only_max_share: number;
  bayes_prior_rating: number;
  bayes_prior_count: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  w_s: 0.45,
  w_b: 0.10,
  w_r: 0.25,
  w_v: 0.15,
  w_t: 0.05,
  group_only_interest_factor: 0.60,
  group_only_max_share: 0.25,
  bayes_prior_rating: 4.0,
  bayes_prior_count: 20,
};

export interface ScoreablePlace {
  place: PlaceSummary;
  interestIds: string[];
  groupIds: string[];
  textSignal?: number;
}

export interface ScoredPlace {
  candidate: ScoreablePlace;
  score: number;
  reason: StopReason;
  isGroupOnlyFiller: boolean;
}

export interface TaxonomyNameLookup {
  groupNamesById: ReadonlyMap<string, string>;
  interestNamesById: ReadonlyMap<string, string>;
}

/**
 * Merges raw `scoring_config` rows over SRS Appendix B defaults.
 * Non-finite or non-numeric entries are ignored so bad rows never break scoring.
 */
export function resolveScoringWeights(
  rows: ReadonlyArray<{ key: string; value: number | string }>,
): ScoringWeights {
  const weights: ScoringWeights = { ...DEFAULT_SCORING_WEIGHTS };
  for (const row of rows) {
    const num = typeof row.value === 'number' ? row.value : Number(row.value);
    if (!Number.isFinite(num)) continue;
    if (row.key in weights) {
      (weights as unknown as Record<string, number>)[row.key] = num;
    }
  }
  return weights;
}

/** Computes combined rating and total review count for ranking (BR-016 keeps display separate). */
function getCombinedRating(place: PlaceSummary): { rating: number; count: number } {
  const tbCount = place.rating.travelbuddy.count;
  const tbAvg = place.rating.travelbuddy.average ?? 0;
  const extCount = place.rating.external?.count ?? 0;
  const extAvg = place.rating.external?.average ?? 0;

  const totalCount = tbCount + extCount;
  if (totalCount <= 0) {
    return { rating: 0, count: 0 };
  }
  const weightedSum = tbAvg * tbCount + extAvg * extCount;
  return { rating: weightedSum / totalCount, count: totalCount };
}

/** Bayesian smoothed rating normalized to [0, 1] (SRS Appendix B). */
export function bayesianRatingScore(
  rating: number,
  reviewCount: number,
  priorRating: number,
  priorCount: number,
): number {
  const denom = priorCount + reviewCount;
  if (denom <= 0) return 0;
  const smoothed = (priorCount * priorRating + rating * reviewCount) / denom;
  return Math.max(0, Math.min(1, smoothed / 5));
}

/** Logarithmic review volume normalized to [0, 1] against `vMax`. */
export function reviewVolumeScore(reviewCount: number, vMax: number): number {
  if (reviewCount <= 0 || vMax <= 0) return 0;
  const denom = Math.log(1 + vMax);
  if (denom <= 0) return 0;
  return Math.max(0, Math.min(1, Math.log(1 + reviewCount) / denom));
}

/**
 * Determines the `StopReason` and relevance signals (S, B) for a place given user picks.
 * Priority: specific interest match > all-in-group pick (60% factor) > group-only filler > manual.
 */
export function evaluatePickMatch(
  candidate: ScoreablePlace,
  picks: readonly Pick[],
  lookup: TaxonomyNameLookup,
  groupOnlyInterestFactor: number,
): {
  S: number;
  B: number;
  reason: StopReason;
  isGroupOnlyFiller: boolean;
} {
  const placeInterestSet = new Set(candidate.interestIds);
  const placeGroupSet = new Set<string>(candidate.groupIds);
  for (const cat of candidate.place.categories) {
    placeGroupSet.add(cat.groupId);
  }

  const matchedInterestIds: string[] = [];
  let primaryInterestGroupId: string | null = null;
  let allInGroupId: string | null = null;
  let groupOnlyGroupId: string | null = null;

  for (const pick of picks) {
    const inGroup = placeGroupSet.has(pick.groupId);

    if (pick.interestIds.length === 0) {
      if (inGroup && allInGroupId === null) {
        allInGroupId = pick.groupId;
      }
      continue;
    }

    let matchedThisPick = false;
    for (const interestId of pick.interestIds) {
      if (placeInterestSet.has(interestId)) {
        matchedThisPick = true;
        if (!matchedInterestIds.includes(interestId)) {
          matchedInterestIds.push(interestId);
        }
        if (primaryInterestGroupId === null) {
          primaryInterestGroupId = pick.groupId;
        }
      }
    }

    if (!matchedThisPick && inGroup && groupOnlyGroupId === null) {
      groupOnlyGroupId = pick.groupId;
    }
  }

  if (matchedInterestIds.length > 0) {
    const firstNames = matchedInterestIds
      .slice(0, 2)
      .map((id) => lookup.interestNamesById.get(id))
      .filter((name): name is string => Boolean(name));
    const label =
      firstNames.length > 0
        ? `Matches ${firstNames.join(', ')}`
        : 'Matches selected interest';

    return {
      S: 1,
      B: 1,
      isGroupOnlyFiller: false,
      reason: {
        kind: 'interest',
        matchedInterestIds,
        groupId: primaryInterestGroupId,
        label,
      },
    };
  }

  if (allInGroupId !== null) {
    const groupName = lookup.groupNamesById.get(allInGroupId);
    return {
      S: groupOnlyInterestFactor,
      B: 1,
      isGroupOnlyFiller: false,
      reason: {
        kind: 'all_in_group',
        matchedInterestIds: [],
        groupId: allInGroupId,
        label: groupName ? `Matches ${groupName} group` : 'Matches selected group',
      },
    };
  }

  if (groupOnlyGroupId !== null) {
    const groupName = lookup.groupNamesById.get(groupOnlyGroupId);
    return {
      S: 0,
      B: 1,
      isGroupOnlyFiller: true,
      reason: {
        kind: 'group_only',
        matchedInterestIds: [],
        groupId: groupOnlyGroupId,
        label: groupName ? `Suggested from ${groupName}` : 'Suggested from selected group',
      },
    };
  }

  return {
    S: 0,
    B: 0,
    isGroupOnlyFiller: false,
    reason: {
      kind: 'manual',
      matchedInterestIds: [],
      groupId: null,
      label: 'Added manually',
    },
  };
}

/**
 * Pure recommendation scorer (SRS Appendix B):
 * score = w_s*S + w_b*B + w_r*bayes(R, v) + w_v*(ln(1+v)/ln(1+v_max)) + w_t*T
 */
export function scorePlace(
  candidate: ScoreablePlace,
  picks: readonly Pick[],
  weights: ScoringWeights,
  vMax: number,
  lookup: TaxonomyNameLookup,
): ScoredPlace {
  const match = evaluatePickMatch(
    candidate,
    picks,
    lookup,
    weights.group_only_interest_factor,
  );
  const { rating, count } = getCombinedRating(candidate.place);
  const bayes = bayesianRatingScore(
    rating,
    count,
    weights.bayes_prior_rating,
    weights.bayes_prior_count,
  );
  const volume = reviewVolumeScore(count, vMax);
  const textSignal = candidate.textSignal ?? 0;

  const score =
    weights.w_s * match.S +
    weights.w_b * match.B +
    weights.w_r * bayes +
    weights.w_v * volume +
    weights.w_t * textSignal;

  return {
    candidate,
    score,
    reason: match.reason,
    isGroupOnlyFiller: match.isGroupOnlyFiller,
  };
}
