import type { Static } from '@sinclair/typebox';
import type {
  DaySchema,
  GenerateItineraryBody,
  ItineraryDraft,
  WarningSchema,
} from '@travelbuddy/contracts';

type Day = Static<typeof DaySchema>;
type Warning = Static<typeof WarningSchema>;
import type {
  ScoreablePlace,
  ScoringWeights,
  TaxonomyNameLookup,
} from '../../../shared/scorer.js';
import { clusterIntoDays, type ClusteredDay } from './cluster.js';
import { checkOpeningHoursWarnings, type OpeningHours } from './opening-hours.js';
import { orderDayStops, type TravelTimeMatrix } from './order.js';
import { selectCandidates } from './select.js';

export { DEFAULT_GOA_BOUNDS, isWithinBounds, type ServiceAreaBounds } from './bounds.js';
export { clusterIntoDays, type ClusteredDay } from './cluster.js';
export {
  addDaysIsoDate,
  checkOpeningHoursWarnings,
  DEFAULT_PLANNED_MINUTES,
  inferPlannedMinutes,
  isPlaceOpenOnWeekday,
  isoDateWeekday,
  type OpeningHours,
} from './opening-hours.js';
export { orderDayStops, START_NODE_KEY, type MatrixLeg, type TravelTimeMatrix } from './order.js';
export { selectCandidates, type SelectionResult } from './select.js';

export interface EnginePlanInput {
  request: GenerateItineraryBody;
  candidates: readonly ScoreablePlace[];
  weights: ScoringWeights;
  vMax: number;
  lookup: TaxonomyNameLookup;
  openingHoursByPlaceId: ReadonlyMap<string, OpeningHours | null>;
}

export interface PlannedClusters {
  clusters: ClusteredDay[];
  selectionWarnings: Warning[];
}

/**
 * Pure Stage 1: Score, select (respecting 25% group-only cap), and cluster candidates into days.
 */
export function planItineraryClusters(input: EnginePlanInput): PlannedClusters {
  const stopsPerDay = input.request.stopsPerDay ?? 4;
  const targetTotal = input.request.days * stopsPerDay;

  const { selected, warnings } = selectCandidates(
    input.candidates,
    input.request.picks,
    input.weights,
    input.vMax,
    input.lookup,
    targetTotal,
  );

  const clusters = clusterIntoDays(
    selected,
    input.request.start,
    input.request.days,
    input.request.startDate,
    input.openingHoursByPlaceId,
  );

  return { clusters, selectionWarnings: warnings };
}

/**
 * Pure Stage 2: Order each day's stops using its travel-time matrix, validate opening hours,
 * and assemble the final `ItineraryDraft` (FR-031..040, FR-100..103).
 */
export function buildItineraryDraft(
  input: EnginePlanInput,
  clusters: readonly ClusteredDay[],
  matricesByDayNo: ReadonlyMap<number, TravelTimeMatrix>,
  selectionWarnings: readonly Warning[],
  routingEstimated: boolean,
): ItineraryDraft {
  const days: Day[] = clusters.map((cluster) => {
    const matrix = matricesByDayNo.get(cluster.dayNo);
    if (!matrix) {
      throw new Error(`Missing travel-time matrix for day ${cluster.dayNo}`);
    }
    return {
      dayNo: cluster.dayNo,
      date: cluster.date,
      stops: orderDayStops(cluster.stops, matrix),
    };
  });

  const warnings: Warning[] = [...selectionWarnings];
  if (routingEstimated) {
    warnings.push({
      code: 'routing_estimated',
      message: 'Road routing unavailable for one or more segments; estimated travel times were used.',
    });
  }
  warnings.push(...checkOpeningHoursWarnings(days, input.openingHoursByPlaceId));

  const effectiveDays = days.length;
  const title =
    effectiveDays === 1
      ? 'Goa Day Trip'
      : `Goa ${effectiveDays}-Day Itinerary`;

  return {
    title,
    start: input.request.start,
    startDate: input.request.startDate,
    radiusM: input.request.radiusM,
    picks: input.request.picks,
    days,
    warnings,
  };
}
