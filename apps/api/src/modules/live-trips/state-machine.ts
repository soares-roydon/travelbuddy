import type { StopStatus } from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';

// FR-065..070, FR-081, BR-011, BR-013, API §5.4 — Pure stop state machine (zero I/O)

export interface StopState {
  id: string;
  placeId: string;
  position: number;
  status: StopStatus;
  visitedAt: string | null;
  visitedBy: 'auto' | 'manual' | null;
}

export interface NormalizedTripStops {
  stops: StopState[];
  currentStopId: string | null;
  allStopsResolved: boolean;
}

export type TransitionActor = 'auto' | 'manual';
export type ManualTargetStatus = 'visited' | 'skipped' | 'upcoming';

/**
 * Enforces API §5.4 invariants:
 * 1. Unique sequential positions 1..n.
 * 2. Lowest-position unresolved stop (`upcoming` or `current`) becomes `current`; all other
 *    unresolved stops become `upcoming`.
 * 3. If no stop is unresolved, `currentStopId = null` and `allStopsResolved = true`.
 */
export function normalizeStopStates(stops: readonly StopState[]): NormalizedTripStops {
  const sorted = [...stops]
    .sort((a, b) => a.position - b.position)
    .map((stop, idx) => ({
      ...stop,
      position: idx + 1,
    }));

  let currentStopId: string | null = null;
  const normalized = sorted.map((stop) => {
    if (stop.status === 'visited' || stop.status === 'skipped') {
      return stop;
    }

    if (currentStopId === null) {
      currentStopId = stop.id;
      return { ...stop, status: 'current' as const };
    }

    return { ...stop, status: 'upcoming' as const };
  });

  return {
    stops: normalized,
    currentStopId,
    allStopsResolved: currentStopId === null,
  };
}

function isAllowedTransition(from: StopStatus, to: ManualTargetStatus): boolean {
  if (from === 'visited') return false;
  if (from === 'current' || from === 'upcoming') {
    return to === 'visited' || to === 'skipped';
  }
  // from === 'skipped'
  return to === 'upcoming';
}

/**
 * Applies a stop status transition and re-normalizes trip invariants (API §5.4).
 * Rejects disallowed transitions (including any transition out of `visited`) with `409 invalid_transition`.
 */
export function applyStopTransition(
  stops: readonly StopState[],
  stopId: string,
  targetStatus: ManualTargetStatus,
  actor: TransitionActor,
  nowIso: string,
): NormalizedTripStops {
  const exists = stops.some((s) => s.id === stopId);
  if (!exists) {
    throw new AppError('not_found', 404, 'Live trip stop not found');
  }

  const updated = stops.map((stop) => {
    if (stop.id !== stopId) return stop;

    if (!isAllowedTransition(stop.status, targetStatus)) {
      throw new AppError(
        'invalid_transition',
        409,
        `Cannot transition stop from '${stop.status}' to '${targetStatus}'`,
      );
    }

    if (targetStatus === 'visited') {
      return {
        ...stop,
        status: 'visited' as const,
        visitedAt: nowIso,
        visitedBy: actor,
      };
    }

    return {
      ...stop,
      status: targetStatus,
      visitedAt: null,
      visitedBy: null,
    };
  });

  return normalizeStopStates(updated);
}

export interface AlternativeStopMutationInput {
  mode: 'replace' | 'add';
  placeId: string;
  newStopId: string;
  replaceStopId?: string;
  position?: number;
}

/**
 * Applies an alternative destination change (`replace` or `add`) and normalizes invariants (FR-081, API §4.6).
 * For `replace`, `replaceStopId` must refer to an unresolved (`upcoming` or `current`) stop.
 */
export function applyAlternativeStopMutation(
  stops: readonly StopState[],
  input: AlternativeStopMutationInput,
): NormalizedTripStops {
  const sorted = [...stops].sort((a, b) => a.position - b.position);

  if (input.mode === 'replace') {
    if (!input.replaceStopId) {
      throw new AppError('validation_failed', 400, 'replaceStopId is required when mode is replace');
    }

    const target = sorted.find((s) => s.id === input.replaceStopId);
    if (!target) {
      throw new AppError('not_found', 404, 'Target stop not found in live trip');
    }

    if (target.status !== 'upcoming' && target.status !== 'current') {
      throw new AppError(
        'invalid_transition',
        409,
        `Cannot replace stop in '${target.status}' status; only 'upcoming' or 'current' stops can be replaced`,
      );
    }

    const replaced = sorted.map((s) =>
      s.id === input.replaceStopId
        ? {
            ...s,
            placeId: input.placeId,
            visitedAt: null,
            visitedBy: null,
          }
        : s,
    );

    return normalizeStopStates(replaced);
  }

  // mode === 'add'
  const requestedIndex =
    input.position !== undefined ? input.position - 1 : sorted.length;
  const insertIndex = Math.max(0, Math.min(sorted.length, requestedIndex));

  const next = [...sorted];
  next.splice(insertIndex, 0, {
    id: input.newStopId,
    placeId: input.placeId,
    position: insertIndex + 1,
    status: 'upcoming',
    visitedAt: null,
    visitedBy: null,
  });

  return normalizeStopStates(next);
}
