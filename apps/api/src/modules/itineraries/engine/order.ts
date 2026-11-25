import type { Static } from '@sinclair/typebox';
import type { RouteLegSummarySchema, StopSchema } from '@travelbuddy/contracts';
import type { ScoredPlace } from '../../../shared/scorer.js';
import { inferPlannedMinutes } from './opening-hours.js';

type RouteLegSummary = Static<typeof RouteLegSummarySchema>;
type Stop = Static<typeof StopSchema>;

export const START_NODE_KEY = '__start__';

export interface MatrixLeg {
  distanceM: number;
  durationS: number;
  source: 'road' | 'estimated';
}

export interface TravelTimeMatrix {
  getLeg(fromKey: string, toKey: string): MatrixLeg;
}

function tourDurationS(order: readonly ScoredPlace[], matrix: TravelTimeMatrix): number {
  if (order.length === 0) return 0;
  let total = matrix.getLeg(START_NODE_KEY, order[0]!.candidate.place.id).durationS;
  for (let i = 0; i < order.length - 1; i++) {
    total += matrix.getLeg(
      order[i]!.candidate.place.id,
      order[i + 1]!.candidate.place.id,
    ).durationS;
  }
  return total;
}

/**
 * Orders a single day's stops using Nearest Neighbour from `start` followed by 2-opt
 * local optimization minimizing total travel duration (FR-037, FR-038).
 */
export function orderDayStops(
  stops: readonly ScoredPlace[],
  matrix: TravelTimeMatrix,
): Stop[] {
  if (stops.length === 0) return [];

  // 1. Nearest Neighbour tour from start
  const unvisited = [...stops];
  const order: ScoredPlace[] = [];
  let currentKey = START_NODE_KEY;

  while (unvisited.length > 0) {
    let bestIdx = 0;
    let bestDuration = Number.POSITIVE_INFINITY;

    for (let i = 0; i < unvisited.length; i++) {
      const candidateKey = unvisited[i]!.candidate.place.id;
      const leg = matrix.getLeg(currentKey, candidateKey);
      if (leg.durationS < bestDuration) {
        bestDuration = leg.durationS;
        bestIdx = i;
      }
    }

    const next = unvisited.splice(bestIdx, 1)[0]!;
    order.push(next);
    currentKey = next.candidate.place.id;
  }

  // 2. 2-opt refinement
  if (order.length >= 3) {
    let improved = true;
    let currentCost = tourDurationS(order, matrix);

    while (improved) {
      improved = false;
      for (let i = 0; i < order.length - 1; i++) {
        for (let j = i + 1; j < order.length; j++) {
          // Reverse segment [i..j]
          const candidateOrder = [
            ...order.slice(0, i),
            ...order.slice(i, j + 1).reverse(),
            ...order.slice(j + 1),
          ];
          const candidateCost = tourDurationS(candidateOrder, matrix);
          if (candidateCost + 1e-6 < currentCost) {
            order.splice(0, order.length, ...candidateOrder);
            currentCost = candidateCost;
            improved = true;
          }
        }
      }
    }
  }

  return order.map((item, idx) => {
    let legToNext: RouteLegSummary | null = null;
    if (idx < order.length - 1) {
      const leg = matrix.getLeg(
        item.candidate.place.id,
        order[idx + 1]!.candidate.place.id,
      );
      legToNext = {
        distanceM: leg.distanceM,
        durationS: leg.durationS,
        source: leg.source,
      };
    }

    return {
      id: null,
      position: idx + 1,
      place: item.candidate.place,
      plannedMinutes: inferPlannedMinutes(item.candidate.place),
      reason: item.reason,
      legToNext,
    };
  });
}
