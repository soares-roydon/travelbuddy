import type { Static } from '@sinclair/typebox';
import type { Pick, WarningSchema } from '@travelbuddy/contracts';
import {
  scorePlace,
  type ScoreablePlace,
  type ScoredPlace,
  type ScoringWeights,
  type TaxonomyNameLookup,
} from '../../../shared/scorer.js';

type Warning = Static<typeof WarningSchema>;

export interface SelectionResult {
  selected: ScoredPlace[];
  warnings: Warning[];
}

function compareScoredPlaces(a: ScoredPlace, b: ScoredPlace): number {
  const scoreDiff = b.score - a.score;
  if (Math.abs(scoreDiff) > 1e-12) return scoreDiff;

  const distA = a.candidate.place.straightLineM ?? Number.MAX_SAFE_INTEGER;
  const distB = b.candidate.place.straightLineM ?? Number.MAX_SAFE_INTEGER;
  if (Math.abs(distA - distB) > 1e-6) return distA - distB;

  return a.candidate.place.id.localeCompare(b.candidate.place.id);
}

/**
 * Ranks candidate places and selects up to `targetTotal` stops.
 * - Specific-interest and all-in-group matches (`primaryPool`) fill slots first.
 * - Group-only places (`fillerPool`) fill remaining slots only, strictly capped at
 *   `weights.group_only_max_share` (25% default) of selected stops (FR-101, BR-018, AC-005).
 */
export function selectCandidates(
  candidates: readonly ScoreablePlace[],
  picks: readonly Pick[],
  weights: ScoringWeights,
  vMax: number,
  lookup: TaxonomyNameLookup,
  targetTotal: number,
): SelectionResult {
  if (candidates.length === 0 || targetTotal <= 0) {
    return { selected: [], warnings: [] };
  }

  const scored = candidates.map((c) => scorePlace(c, picks, weights, vMax, lookup));
  const primaryPool = scored.filter((s) => !s.isGroupOnlyFiller).sort(compareScoredPlaces);
  const fillerPool = scored.filter((s) => s.isGroupOnlyFiller).sort(compareScoredPlaces);

  const selected = primaryPool.slice(0, targetTotal);
  const warnings: Warning[] = [];

  const maxShare = Math.max(0, Math.min(0.99, weights.group_only_max_share));
  const remainingSlots = targetTotal - selected.length;

  let fillersUsed = 0;
  if (remainingSlots > 0 && fillerPool.length > 0 && selected.length > 0 && maxShare > 0) {
    // Ensure both F / (P + F) <= maxShare and F <= floor(targetTotal * maxShare)
    const maxBySelectedRatio = Math.floor(
      (selected.length * maxShare) / (1 - maxShare) + 1e-9,
    );
    const maxByTargetShare = Math.floor(targetTotal * maxShare + 1e-9);
    const maxFillers = Math.min(remainingSlots, maxBySelectedRatio, maxByTargetShare);

    if (maxFillers > 0) {
      const chosenFillers = fillerPool.slice(0, maxFillers);
      selected.push(...chosenFillers);
      fillersUsed = chosenFillers.length;
    }
  }

  if (fillersUsed > 0) {
    warnings.push({
      code: 'group_only_fillers_used',
      message: `${fillersUsed} stop(s) were added from selected groups to fill the itinerary.`,
    });
  }

  if (selected.length > 0 && selected.length < targetTotal) {
    warnings.push({
      code: 'fewer_places_than_requested',
      message: `Found ${selected.length} matching place(s) out of ${targetTotal} requested.`,
    });
  }

  return { selected, warnings };
}
