import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/shared/app-error.js';
import {
  applyAlternativeStopMutation,
  applyStopTransition,
  normalizeStopStates,
  type StopState,
} from '../../src/modules/live-trips/state-machine.js';

function makeStops(): StopState[] {
  return [
    {
      id: 'stop-1',
      placeId: 'place-1',
      position: 1,
      status: 'current',
      visitedAt: null,
      visitedBy: null,
    },
    {
      id: 'stop-2',
      placeId: 'place-2',
      position: 2,
      status: 'upcoming',
      visitedAt: null,
      visitedBy: null,
    },
    {
      id: 'stop-3',
      placeId: 'place-3',
      position: 3,
      status: 'upcoming',
      visitedAt: null,
      visitedBy: null,
    },
  ];
}

describe('Live trip stop state machine (FR-065..070, BR-011, BR-013, API §5.4)', () => {
  const now = '2026-11-25T12:00:00.000Z';

  it('normalizes sequential positions and assigns lowest unresolved stop as current', () => {
    const res = normalizeStopStates([
      { id: 's3', placeId: 'p3', position: 30, status: 'upcoming', visitedAt: null, visitedBy: null },
      { id: 's1', placeId: 'p1', position: 5, status: 'visited', visitedAt: now, visitedBy: 'auto' },
      { id: 's2', placeId: 'p2', position: 10, status: 'upcoming', visitedAt: null, visitedBy: null },
    ]);

    expect(res.stops.map((s) => [s.id, s.position, s.status])).toEqual([
      ['s1', 1, 'visited'],
      ['s2', 2, 'current'],
      ['s3', 3, 'upcoming'],
    ]);
    expect(res.currentStopId).toBe('s2');
    expect(res.allStopsResolved).toBe(false);
  });

  it('transitions current -> visited and promotes next upcoming stop (FR-067..069, AC-013)', () => {
    const res = applyStopTransition(makeStops(), 'stop-1', 'visited', 'manual', now);
    expect(res.stops[0]).toMatchObject({
      id: 'stop-1',
      status: 'visited',
      visitedAt: now,
      visitedBy: 'manual',
    });
    expect(res.stops[1]?.status).toBe('current');
    expect(res.currentStopId).toBe('stop-2');
    expect(res.allStopsResolved).toBe(false);
  });

  it('transitions upcoming -> skipped and skipped -> upcoming with current recalculation (FR-070)', () => {
    const step1 = applyStopTransition(makeStops(), 'stop-1', 'skipped', 'manual', now);
    expect(step1.currentStopId).toBe('stop-2');
    expect(step1.stops[0]).toMatchObject({
      id: 'stop-1',
      status: 'skipped',
      visitedAt: null,
      visitedBy: null,
    });

    // Re-queueing stop-1 as upcoming makes it current again because position 1 < position 2
    const step2 = applyStopTransition(step1.stops, 'stop-1', 'upcoming', 'manual', now);
    expect(step2.currentStopId).toBe('stop-1');
    expect(step2.stops[0]?.status).toBe('current');
    expect(step2.stops[1]?.status).toBe('upcoming');
  });

  it('sets currentStopId = null and allStopsResolved = true when all stops are resolved', () => {
    const s1 = applyStopTransition(makeStops(), 'stop-1', 'visited', 'auto', now);
    const s2 = applyStopTransition(s1.stops, 'stop-2', 'skipped', 'manual', now);
    const s3 = applyStopTransition(s2.stops, 'stop-3', 'visited', 'manual', now);

    expect(s3.currentStopId).toBeNull();
    expect(s3.allStopsResolved).toBe(true);
  });

  it('rejects any transition out of visited and invalid transitions with 409 invalid_transition', () => {
    const visitedState = applyStopTransition(makeStops(), 'stop-1', 'visited', 'manual', now);

    for (const target of ['visited', 'skipped', 'upcoming'] as const) {
      expect(() =>
        applyStopTransition(visitedState.stops, 'stop-1', target, 'manual', now),
      ).toThrowError(AppError);

      try {
        applyStopTransition(visitedState.stops, 'stop-1', target, 'manual', now);
      } catch (err) {
        expect((err as AppError).code).toBe('invalid_transition');
        expect((err as AppError).statusCode).toBe(409);
      }
    }

    // skipped -> visited is disallowed directly per API §5.4
    const skippedState = applyStopTransition(makeStops(), 'stop-2', 'skipped', 'manual', now);
    expect(() =>
      applyStopTransition(skippedState.stops, 'stop-2', 'visited', 'manual', now),
    ).toThrowError(AppError);
  });

  it('applies alternative replace only on upcoming/current stops and rejects visited/skipped', () => {
    const s1 = applyStopTransition(makeStops(), 'stop-1', 'visited', 'manual', now);
    const s2 = applyStopTransition(s1.stops, 'stop-2', 'skipped', 'manual', now);

    // Cannot replace visited stop
    expect(() =>
      applyAlternativeStopMutation(s2.stops, {
        mode: 'replace',
        placeId: 'place-alt',
        newStopId: 'unused',
        replaceStopId: 'stop-1',
      }),
    ).toThrowError(/visited/);

    // Cannot replace skipped stop
    expect(() =>
      applyAlternativeStopMutation(s2.stops, {
        mode: 'replace',
        placeId: 'place-alt',
        newStopId: 'unused',
        replaceStopId: 'stop-2',
      }),
    ).toThrowError(/skipped/);

    // Replacing current stop-3 succeeds
    const replaced = applyAlternativeStopMutation(s2.stops, {
      mode: 'replace',
      placeId: 'place-alt',
      newStopId: 'unused',
      replaceStopId: 'stop-3',
    });
    expect(replaced.stops[2]?.placeId).toBe('place-alt');
    expect(replaced.stops[2]?.status).toBe('current');
    expect(replaced.currentStopId).toBe('stop-3');
  });

  it('applies alternative add at specified position and renumbers positions', () => {
    const added = applyAlternativeStopMutation(makeStops(), {
      mode: 'add',
      placeId: 'place-new',
      newStopId: 'stop-new',
      position: 1,
    });

    expect(added.stops.map((s) => [s.id, s.position, s.status])).toEqual([
      ['stop-new', 1, 'current'],
      ['stop-1', 2, 'upcoming'],
      ['stop-2', 3, 'upcoming'],
      ['stop-3', 4, 'upcoming'],
    ]);
    expect(added.currentStopId).toBe('stop-new');
  });
});
