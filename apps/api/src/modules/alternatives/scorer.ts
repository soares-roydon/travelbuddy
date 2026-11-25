import type { AlternativeResult, Pick, PlaceSummary, StopReason } from '@travelbuddy/contracts';

// FR-077, FR-078, FR-100, SRS Appendix B — Pure alternatives ranking & reason builder (zero I/O)

export interface ScoringWeights {
  w_s: number;
  w_b: number;
  w_r: number;
  w_v: number;
  w_t: number;
  w_p: number;
}

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  w_s: 0.45,
  w_b: 0.10,
  w_r: 0.25,
  w_v: 0.10,
  w_t: 0.0,
  w_p: 0.10,
};

export interface CandidateInterestRef {
  id: string;
  name: string;
  groupId: string;
}

export interface CandidateGroupRef {
  id: string;
  name: string;
}

export interface AlternativeCandidate {
  place: PlaceSummary;
  straightLineM: number;
  interests: CandidateInterestRef[];
  groups: CandidateGroupRef[];
}

export interface RankingCriteria {
  picks: Pick[];
  groupIds?: string[];
  interestIds?: string[];
  maxStraightLineM: number;
  limit: number;
}

const BAYES_PRIOR_M = 10;
const BAYES_PRIOR_C = 4.0;
const GROUP_ONLY_INTEREST_FACTOR = 0.6; // FR-100: 60% of interest weight

function combinedRatingStats(place: PlaceSummary): { avg: number; count: number } {
  const tb = place.rating.travelbuddy;
  const ext = place.rating.external;

  let weightedSum = 0;
  let totalCount = 0;

  if (tb.average !== null && tb.count > 0) {
    weightedSum += tb.average * tb.count;
    totalCount += tb.count;
  }
  if (ext !== null && ext.count > 0) {
    weightedSum += ext.average * ext.count;
    totalCount += ext.count;
  }

  if (totalCount === 0) {
    return { avg: 0, count: 0 };
  }
  return { avg: weightedSum / totalCount, count: totalCount };
}

function buildEffectiveSelection(criteria: RankingCriteria): {
  selectedInterestIds: Set<string>;
  selectedGroupIds: Set<string>;
  groupOnlyGroupIds: Set<string>;
} {
  const hasExplicitGroups = criteria.groupIds !== undefined && criteria.groupIds.length > 0;
  const hasExplicitInterests =
    criteria.interestIds !== undefined && criteria.interestIds.length > 0;

  if (hasExplicitGroups || hasExplicitInterests) {
    const selectedInterestIds = new Set(criteria.interestIds ?? []);
    const selectedGroupIds = new Set(criteria.groupIds ?? []);
    const groupOnlyGroupIds = new Set<string>();

    if (!hasExplicitInterests) {
      for (const gid of selectedGroupIds) {
        groupOnlyGroupIds.add(gid);
      }
    }
    return { selectedInterestIds, selectedGroupIds, groupOnlyGroupIds };
  }

  const selectedInterestIds = new Set<string>();
  const selectedGroupIds = new Set<string>();
  const groupOnlyGroupIds = new Set<string>();

  for (const pick of criteria.picks) {
    selectedGroupIds.add(pick.groupId);
    if (pick.interestIds.length === 0) {
      groupOnlyGroupIds.add(pick.groupId);
    } else {
      for (const iid of pick.interestIds) {
        selectedInterestIds.add(iid);
      }
    }
  }

  return { selectedInterestIds, selectedGroupIds, groupOnlyGroupIds };
}

function buildReason(
  matchedInterests: CandidateInterestRef[],
  matchedGroups: CandidateGroupRef[],
  allGroups: CandidateGroupRef[],
): StopReason {
  if (matchedInterests.length > 0) {
    const primary = matchedInterests[0]!;
    const names = matchedInterests.slice(0, 2).map((i) => i.name).join(', ');
    return {
      kind: 'alternative',
      matchedInterestIds: matchedInterests.map((i) => i.id),
      groupId: primary.groupId,
      label: `Matches ${names}`,
    };
  }

  if (matchedGroups.length > 0) {
    const primary = matchedGroups[0]!;
    return {
      kind: 'alternative',
      matchedInterestIds: [],
      groupId: primary.id,
      label: `In ${primary.name}`,
    };
  }

  return {
    kind: 'alternative',
    matchedInterestIds: [],
    groupId: allGroups[0]?.id ?? null,
    label: 'Nearby recommendation',
  };
}

/**
 * Ranks nearby alternative POIs using Appendix B weighting (specific interests weighted above
 * broad groups per FR-077, group-with-no-interests at 60% per FR-100, plus Bayesian rating,
 * review volume, and geographical proximity per FR-078).
 */
export function rankAlternatives(
  candidates: readonly AlternativeCandidate[],
  criteria: RankingCriteria,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
): AlternativeResult[] {
  if (candidates.length === 0) return [];

  const { selectedInterestIds, selectedGroupIds, groupOnlyGroupIds } =
    buildEffectiveSelection(criteria);

  const stats = candidates.map((c) => combinedRatingStats(c.place));
  const vMax = Math.max(0, ...stats.map((s) => s.count));
  const logDenom = vMax > 0 ? Math.log(1 + vMax) : 1;

  const scored: AlternativeResult[] = candidates.map((candidate, idx) => {
    const matchedInterests = candidate.interests.filter((i) =>
      selectedInterestIds.has(i.id),
    );
    const matchedGroups = candidate.groups.filter((g) => selectedGroupIds.has(g.id));
    const matchesEmptyInterestGroup = candidate.groups.some((g) =>
      groupOnlyGroupIds.has(g.id),
    );

    const sTerm =
      matchedInterests.length > 0
        ? 1
        : matchesEmptyInterestGroup
          ? GROUP_ONLY_INTEREST_FACTOR
          : 0;
    const bTerm =
      matchedGroups.length > 0 || matchedInterests.length > 0 ? 1 : 0;

    const { avg, count } = stats[idx]!;
    const bayesNorm =
      count > 0
        ? (count * avg + BAYES_PRIOR_M * BAYES_PRIOR_C) / (count + BAYES_PRIOR_M) / 5
        : 0;
    const volumeNorm = count > 0 && logDenom > 0 ? Math.log(1 + count) / logDenom : 0;
    const proximityNorm =
      criteria.maxStraightLineM > 0
        ? Math.max(0, 1 - candidate.straightLineM / criteria.maxStraightLineM)
        : 1;

    const score =
      weights.w_s * sTerm +
      weights.w_b * bTerm +
      weights.w_r * bayesNorm +
      weights.w_v * volumeNorm +
      weights.w_p * proximityNorm;

    return {
      place: {
        ...candidate.place,
        straightLineM: candidate.straightLineM,
      },
      straightLineM: candidate.straightLineM,
      score: Number(score.toFixed(6)),
      reason: buildReason(matchedInterests, matchedGroups, candidate.groups),
    };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.straightLineM !== b.straightLineM) return a.straightLineM - b.straightLineM;
    return a.place.id.localeCompare(b.place.id);
  });

  return scored.slice(0, criteria.limit);
}
