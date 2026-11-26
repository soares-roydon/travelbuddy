'use client';

import type { LiveTrip } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import {
  BottomSheet,
  Button,
  IconButton,
  Note,
  SegmentedControl,
  useToast,
} from '@/components/ui';
import {
  api,
  isApiError,
  type ItinerarySummary,
  type LiveTripSummary,
} from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  formatApiErrorMessage,
  formatDateRange,
  formatDateTimeShort,
  makeIdempotencyKey,
} from '@/features/planner/draftStore';

type TripsTab = 'planned' | 'completed';

/**
 * Planned & Completed trips hub (/trips) matching docs/designs/plan-trips.html Frame 5.
 * Shows active live trip card, cursor-paginated saved itineraries, and ended trip history (FR-043, FR-064, FR-072, OI-015).
 */
export function TripsHub() {
  const router = useRouter();
  const { status: authStatus } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<TripsTab>('planned');

  const [activeTrip, setActiveTrip] = useState<LiveTrip | null>(null);
  const [itineraries, setItineraries] = useState<ItinerarySummary[]>([]);
  const [itinerariesCursor, setItinerariesCursor] = useState<string | null>(null);
  const [loadingPlanned, setLoadingPlanned] = useState(false);
  const [loadingMorePlanned, setLoadingMorePlanned] = useState(false);
  const [plannedError, setPlannedError] = useState<string | null>(null);

  const [completedTrips, setCompletedTrips] = useState<LiveTripSummary[]>([]);
  const [completedCursor, setCompletedCursor] = useState<string | null>(null);
  const [loadingCompleted, setLoadingCompleted] = useState(false);
  const [loadingMoreCompleted, setLoadingMoreCompleted] = useState(false);
  const [completedError, setCompletedError] = useState<string | null>(null);

  const [titleByItineraryId, setTitleByItineraryId] = useState<Record<string, string>>({});

  const [dayPickerTarget, setDayPickerTarget] = useState<ItinerarySummary | null>(null);
  const [startingItineraryId, setStartingItineraryId] = useState<string | null>(null);
  const [startError, setStartError] = useState<{ message: string; activeTripId?: string } | null>(
    null,
  );

  const [actionTarget, setActionTarget] = useState<ItinerarySummary | null>(null);
  const [confirmDeleteItinerary, setConfirmDeleteItinerary] = useState<ItinerarySummary | null>(
    null,
  );
  const [deletingItinerary, setDeletingItinerary] = useState(false);
  const [deleteItineraryError, setDeleteItineraryError] = useState<string | null>(null);

  const [confirmDeleteTrip, setConfirmDeleteTrip] = useState<LiveTripSummary | null>(null);
  const [deletingTrip, setDeletingTrip] = useState(false);

  const loadPlanned = useCallback(async (opts?: { cursor?: string; append?: boolean }) => {
    if (opts?.append) {
      setLoadingMorePlanned(true);
    } else {
      setLoadingPlanned(true);
    }
    setPlannedError(null);
    try {
      const [page, active] = await Promise.all([
        api.itineraries.list({ limit: 20, cursor: opts?.cursor }),
        opts?.append
          ? Promise.resolve(undefined)
          : api.liveTrips.getActive().catch((err) => {
              if (isApiError(err) && err.status === 404) return null;
              return null;
            }),
      ]);

      setItineraries((prev) => (opts?.append ? [...prev, ...page.items] : page.items));
      setItinerariesCursor(page.nextCursor);
      setTitleByItineraryId((prev) => {
        const next = { ...prev };
        for (const item of page.items) {
          if (item.title) next[item.id] = item.title;
        }
        return next;
      });
      if (active !== undefined) {
        setActiveTrip(active);
      }
    } catch (err) {
      setPlannedError(formatApiErrorMessage(err, 'Could not load your saved itineraries.'));
    } finally {
      setLoadingPlanned(false);
      setLoadingMorePlanned(false);
    }
  }, []);

  const loadCompleted = useCallback(async (opts?: { cursor?: string; append?: boolean }) => {
    if (opts?.append) {
      setLoadingMoreCompleted(true);
    } else {
      setLoadingCompleted(true);
    }
    setCompletedError(null);
    try {
      const page = await api.liveTrips.list({ limit: 20, cursor: opts?.cursor });
      const ended = page.items.filter((item) => item.status === 'ended');
      setCompletedTrips((prev) => (opts?.append ? [...prev, ...ended] : ended));
      setCompletedCursor(page.nextCursor);
    } catch (err) {
      setCompletedError(formatApiErrorMessage(err, 'Could not load completed trips.'));
    } finally {
      setLoadingCompleted(false);
      setLoadingMoreCompleted(false);
    }
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated') return;
    void loadPlanned();
    void loadCompleted();
  }, [authStatus, loadPlanned, loadCompleted]);

  // Resolve active trip's itinerary title if it wasn't on the first page of itineraries
  useEffect(() => {
    if (!activeTrip || titleByItineraryId[activeTrip.itineraryId]) return;
    let cancelled = false;
    void api.itineraries
      .getById(activeTrip.itineraryId)
      .then((it) => {
        if (!cancelled && it.title) {
          setTitleByItineraryId((prev) => ({ ...prev, [it.id]: it.title! }));
        }
      })
      .catch(() => {
        // Ignore if itinerary was deleted or unavailable
      });
    return () => {
      cancelled = true;
    };
  }, [activeTrip, titleByItineraryId]);

  const activeTripStats = useMemo(() => {
    if (!activeTrip) return null;
    const total = activeTrip.stops.length;
    const done = activeTrip.stops.filter(
      (s) => s.status === 'visited' || s.status === 'skipped',
    ).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, pct };
  }, [activeTrip]);

  const handleStartTrip = async (itineraryId: string, dayNo: number) => {
    setStartingItineraryId(itineraryId);
    setStartError(null);
    try {
      const trip = await api.liveTrips.start({ itineraryId, dayNo }, makeIdempotencyKey());
      setDayPickerTarget(null);
      router.push(`/trips/${trip.id}/live`);
    } catch (err) {
      if (isApiError(err) && err.code === 'trip_already_active') {
        setDayPickerTarget(null);
        setStartError({
          message: 'You already have an active live trip. Resume or end it before starting a new one.',
          activeTripId: err.activeTripId,
        });
      } else {
        setStartError({
          message: formatApiErrorMessage(err, 'Could not start live trip.'),
        });
      }
    } finally {
      setStartingItineraryId(null);
    }
  };

  const handleDeleteItinerary = async () => {
    if (!confirmDeleteItinerary) return;
    setDeletingItinerary(true);
    setDeleteItineraryError(null);
    try {
      await api.itineraries.remove(confirmDeleteItinerary.id);
      setItineraries((prev) => prev.filter((item) => item.id !== confirmDeleteItinerary.id));
      setConfirmDeleteItinerary(null);
      showToast({ message: 'Itinerary deleted', icon: 'trash', tone: 'info' });
    } catch (err) {
      if (isApiError(err) && err.code === 'itinerary_in_active_trip') {
        setDeleteItineraryError(
          'This itinerary is currently in an active live trip. End that trip first.',
        );
      } else {
        setDeleteItineraryError(formatApiErrorMessage(err, 'Could not delete itinerary.'));
      }
    } finally {
      setDeletingItinerary(false);
    }
  };

  const handleDeleteCompletedTrip = async () => {
    if (!confirmDeleteTrip) return;
    setDeletingTrip(true);
    try {
      await api.liveTrips.remove(confirmDeleteTrip.id);
      setCompletedTrips((prev) => prev.filter((item) => item.id !== confirmDeleteTrip.id));
      setConfirmDeleteTrip(null);
      showToast({ message: 'Trip deleted', icon: 'trash', tone: 'info' });
    } catch (err) {
      showToast({
        message: formatApiErrorMessage(err, 'Could not delete trip.'),
        icon: 'info',
        tone: 'err',
      });
    } finally {
      setDeletingTrip(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
      {/* Top Bar */}
      <header className="flex items-center justify-between gap-2 px-5 pt-2 pb-1 min-h-[54px] flex-none">
        <h1 className="text-[26px] font-bold leading-[1.1]">Trips</h1>
        <Link
          href="/plan"
          aria-label="Plan a new trip"
          className="w-[44px] h-[44px] rounded-[14px] bg-[var(--azul)] text-white grid place-items-center hover:bg-[var(--azul-d)] transition-colors"
        >
          <Icon name="plus" />
        </Link>
      </header>

      {/* Segmented Control */}
      <div className="px-5 my-2 flex-none">
        <SegmentedControl
          ariaLabel="Trips filter"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'planned', label: 'Planned' },
            { value: 'completed', label: 'Completed' },
          ]}
        />
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-4 space-y-3.5">
        {authStatus === 'loading' ? (
          <div className="space-y-3 pt-2" aria-label="Checking session">
            <div className="h-32 rounded-[20px] bg-[var(--line)] animate-pulse" />
            <div className="h-28 rounded-[20px] bg-[var(--line)] animate-pulse" />
          </div>
        ) : authStatus === 'unauthenticated' ? (
          <div className="bg-white rounded-[20px] p-5 shadow-[0_0_0_1px_var(--line)] space-y-3 text-center mt-2">
            <h2 className="text-[18px] font-bold">Sign in to see your trips</h2>
            <p className="text-[13.5px] text-[var(--ink2)]">
              Save personalized Goa itineraries, track live progress, and view past trips.
            </p>
            <Button onClick={() => router.push('/login?next=/trips')}>Sign in</Button>
          </div>
        ) : tab === 'planned' ? (
          <>
            {startError ? (
              <div className="space-y-2">
                <Note variant="warn">{startError.message}</Note>
                {startError.activeTripId ? (
                  <Button
                    variant="mango"
                    size="sm"
                    fullWidth={false}
                    onClick={() => router.push(`/trips/${startError.activeTripId}/live`)}
                  >
                    <Icon name="nav" size="xs" />
                    Resume active trip
                  </Button>
                ) : null}
              </div>
            ) : null}

            {/* Active Live Trip Card */}
            {activeTrip && activeTripStats ? (
              <div className="bg-white rounded-[20px] p-4 shadow-[0_0_0_2px_var(--mango)]">
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="font-[family-name:var(--f-d)] text-[18px] font-bold leading-[1.2] truncate">
                      {titleByItineraryId[activeTrip.itineraryId] || 'Active Goa trip'}
                    </div>
                    <div className="text-[13px] text-[var(--ink2)] tn mt-0.5">
                      {formatDateTimeShort(activeTrip.startedAt)} · {activeTripStats.total} stops
                    </div>
                  </div>
                  <span className="text-[11.5px] font-bold px-[9px] py-[3px] rounded-[9px] bg-[var(--mango-t)] text-[var(--mango-d)] whitespace-nowrap">
                    Live now
                  </span>
                </div>

                <div className="h-[6px] rounded-[3px] bg-[var(--line)] overflow-hidden mt-3">
                  <div
                    className="h-full bg-[var(--palm)] rounded-[3px] transition-all"
                    style={{ width: `${activeTripStats.pct}%` }}
                  />
                </div>
                <div className="text-[12px] text-[var(--ink2)] mt-1.5 mb-3 tn">
                  Day {activeTrip.dayNo} · {activeTripStats.done} of {activeTripStats.total} stops
                  done
                </div>

                <Button
                  variant="mango"
                  onClick={() => router.push(`/trips/${activeTrip.id}/live`)}
                >
                  <Icon name="nav" size="sm" />
                  Resume live trip
                </Button>
              </div>
            ) : null}

            {loadingPlanned ? (
              <div className="space-y-3" aria-label="Loading saved itineraries">
                {[1, 2].map((n) => (
                  <div key={n} className="h-32 rounded-[20px] bg-[var(--line)] animate-pulse" />
                ))}
              </div>
            ) : plannedError ? (
              <div className="space-y-3">
                <Note variant="err">{plannedError}</Note>
                <Button variant="alt" size="sm" fullWidth={false} onClick={() => void loadPlanned()}>
                  Retry
                </Button>
              </div>
            ) : itineraries.length === 0 ? (
              <div className="bg-white rounded-[20px] p-5 shadow-[0_0_0_1px_var(--line)] text-center space-y-3">
                <h2 className="text-[17px] font-bold">No saved itineraries yet</h2>
                <p className="text-[13.5px] text-[var(--ink2)]">
                  Pick your start point and interests to build your first Goa trip.
                </p>
                <Button onClick={() => router.push('/plan')}>Plan a trip</Button>
              </div>
            ) : (
              <>
                {itineraries.map((summary) => {
                  const displayTitle = summary.title || 'Untitled itinerary';
                  return (
                    <article
                      key={summary.id}
                      className="bg-white rounded-[20px] p-4 shadow-[0_0_0_1px_var(--line)]"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex-1 min-w-0">
                          <h2 className="font-[family-name:var(--f-d)] text-[18px] font-bold leading-[1.2] truncate">
                            {displayTitle}
                          </h2>
                          <div className="text-[13px] text-[var(--ink2)] tn mt-0.5">
                            {formatDateRange(summary.startDate, summary.dayCount)} ·{' '}
                            {summary.dayCount} {summary.dayCount === 1 ? 'day' : 'days'} ·{' '}
                            {summary.stopCount} {summary.stopCount === 1 ? 'stop' : 'stops'}
                          </div>
                        </div>
                        <span className="text-[11.5px] font-bold px-[9px] py-[3px] rounded-[9px] bg-[var(--azul-t)] text-[var(--azul-d)] whitespace-nowrap">
                          Planned
                        </span>
                      </div>

                      <div className="flex items-center gap-2 mt-3.5">
                        <Button
                          variant="alt"
                          size="sm"
                          className="flex-1"
                          onClick={() => router.push(`/itineraries/${summary.id}`)}
                        >
                          View
                        </Button>
                        <Button
                          size="sm"
                          className="flex-1"
                          loading={startingItineraryId === summary.id}
                          onClick={() => {
                            if (summary.dayCount > 1) {
                              setDayPickerTarget(summary);
                            } else {
                              void handleStartTrip(summary.id, 1);
                            }
                          }}
                        >
                          Start trip
                        </Button>
                        <IconButton
                          label={`More options for ${displayTitle}`}
                          onClick={() => setActionTarget(summary)}
                          className="w-[40px] h-[40px] text-[var(--ink3)]"
                        >
                          <Icon name="more" />
                        </IconButton>
                      </div>
                    </article>
                  );
                })}

                {itinerariesCursor ? (
                  <Button
                    variant="alt"
                    size="sm"
                    loading={loadingMorePlanned}
                    onClick={() => void loadPlanned({ cursor: itinerariesCursor, append: true })}
                  >
                    Load more itineraries
                  </Button>
                ) : null}
              </>
            )}
          </>
        ) : (
          /* Completed Tab */
          <>
            {loadingCompleted ? (
              <div className="space-y-3" aria-label="Loading completed trips">
                {[1, 2].map((n) => (
                  <div key={n} className="h-28 rounded-[20px] bg-[var(--line)] animate-pulse" />
                ))}
              </div>
            ) : completedError ? (
              <div className="space-y-3">
                <Note variant="err">{completedError}</Note>
                <Button
                  variant="alt"
                  size="sm"
                  fullWidth={false}
                  onClick={() => void loadCompleted()}
                >
                  Retry
                </Button>
              </div>
            ) : completedTrips.length === 0 ? (
              <div className="bg-white rounded-[20px] p-5 shadow-[0_0_0_1px_var(--line)] text-center space-y-2">
                <h2 className="text-[17px] font-bold">No completed trips yet</h2>
                <p className="text-[13.5px] text-[var(--ink2)]">
                  Trips you finish will appear here with stop statuses and visit times.
                </p>
              </div>
            ) : (
              <>
                {completedTrips.map((trip) => {
                  const title =
                    titleByItineraryId[trip.itineraryId] || `Goa trip · Day ${trip.dayNo}`;
                  return (
                    <article
                      key={trip.id}
                      className="bg-white rounded-[20px] p-4 shadow-[0_0_0_1px_var(--line)]"
                    >
                      <div className="flex items-start gap-3">
                        <div className="flex-1 min-w-0">
                          <h2 className="font-[family-name:var(--f-d)] text-[18px] font-bold leading-[1.2] truncate">
                            {title}
                          </h2>
                          <div className="text-[13px] text-[var(--ink2)] tn mt-0.5">
                            {formatDateTimeShort(trip.endedAt ?? trip.startedAt)} · Day {trip.dayNo}
                          </div>
                        </div>
                        <span className="text-[11.5px] font-bold px-[9px] py-[3px] rounded-[9px] bg-[var(--palm-t)] text-[var(--palm)] whitespace-nowrap">
                          Completed
                        </span>
                      </div>

                      <div className="text-[12.5px] text-[var(--ink2)] mt-2.5 tn">
                        {trip.visitedCount} visited · {trip.skippedCount} skipped · {trip.stopCount}{' '}
                        stops
                      </div>

                      <div className="flex items-center gap-2 mt-3.5">
                        <Button
                          variant="alt"
                          size="sm"
                          className="flex-1"
                          onClick={() => router.push(`/trips/${trip.id}`)}
                        >
                          View details
                        </Button>
                        <IconButton
                          label={`Delete completed trip ${title}`}
                          onClick={() => setConfirmDeleteTrip(trip)}
                          className="w-[40px] h-[40px] text-[var(--lat)]"
                        >
                          <Icon name="trash" size="sm" />
                        </IconButton>
                      </div>
                    </article>
                  );
                })}

                {completedCursor ? (
                  <Button
                    variant="alt"
                    size="sm"
                    loading={loadingMoreCompleted}
                    onClick={() => void loadCompleted({ cursor: completedCursor, append: true })}
                  >
                    Load more trips
                  </Button>
                ) : null}
              </>
            )}
          </>
        )}
      </div>

      {/* Multi-day Start Trip Picker */}
      <BottomSheet
        open={dayPickerTarget !== null}
        onClose={() => setDayPickerTarget(null)}
        mode="modal"
        ariaLabel="Choose day to start trip"
        header={
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[20px] font-bold">Which day are you starting?</h2>
            <IconButton label="Close day picker" onClick={() => setDayPickerTarget(null)}>
              <Icon name="x" size="sm" />
            </IconButton>
          </div>
        }
      >
        {dayPickerTarget ? (
          <div className="space-y-2 pb-2">
            {Array.from({ length: dayPickerTarget.dayCount }, (_, idx) => idx + 1).map((dayNo) => (
              <button
                key={dayNo}
                type="button"
                disabled={startingItineraryId !== null}
                onClick={() => void handleStartTrip(dayPickerTarget.id, dayNo)}
                className="w-full flex items-center justify-between px-4 py-3 rounded-[14px] bg-white shadow-[inset_0_0_0_1.5px_var(--line)] text-left"
              >
                <span className="text-[15.5px] font-bold">Day {dayNo}</span>
                <span className="font-bold text-[15px] text-[var(--azul)] px-2 py-1">Start</span>
              </button>
            ))}
          </div>
        ) : null}
      </BottomSheet>

      {/* Itinerary Action Menu */}
      <BottomSheet
        open={actionTarget !== null}
        onClose={() => setActionTarget(null)}
        mode="modal"
        ariaLabel="Itinerary actions"
        header={
          <h2 className="text-[18px] font-bold truncate">
            {actionTarget?.title || 'Untitled itinerary'}
          </h2>
        }
      >
        {actionTarget ? (
          <div className="divide-y divide-[var(--line)] pb-2">
            <button
              type="button"
              onClick={() => {
                const target = actionTarget;
                setActionTarget(null);
                router.push(`/itineraries/${target.id}/edit`);
              }}
              className="w-full py-3.5 flex items-center gap-3 text-[15px] font-semibold text-left"
            >
              <Icon name="pencil" size="sm" className="text-[var(--azul)]" />
              Edit itinerary
            </button>
            <button
              type="button"
              onClick={() => {
                const target = actionTarget;
                setActionTarget(null);
                setDeleteItineraryError(null);
                setConfirmDeleteItinerary(target);
              }}
              className="w-full py-3.5 flex items-center gap-3 text-[15px] font-semibold text-[var(--lat)] text-left"
            >
              <Icon name="trash" size="sm" />
              Delete itinerary
            </button>
          </div>
        ) : null}
      </BottomSheet>

      {/* Confirm Delete Itinerary */}
      <BottomSheet
        open={confirmDeleteItinerary !== null}
        onClose={() => setConfirmDeleteItinerary(null)}
        mode="modal"
        ariaLabel="Confirm delete itinerary"
        header={<h2 className="text-[20px] font-bold">Delete itinerary?</h2>}
      >
        <div className="space-y-3 pb-2">
          <p className="text-[14.5px] text-[var(--ink2)]">
            Delete <b>{confirmDeleteItinerary?.title || 'this itinerary'}</b> permanently?
          </p>
          {deleteItineraryError ? <Note variant="err">{deleteItineraryError}</Note> : null}
          <div className="flex gap-2.5">
            <Button variant="alt" onClick={() => setConfirmDeleteItinerary(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={deletingItinerary}
              onClick={() => void handleDeleteItinerary()}
            >
              Delete
            </Button>
          </div>
        </div>
      </BottomSheet>

      {/* Confirm Delete Completed Trip */}
      <BottomSheet
        open={confirmDeleteTrip !== null}
        onClose={() => setConfirmDeleteTrip(null)}
        mode="modal"
        ariaLabel="Confirm delete trip history"
        header={<h2 className="text-[20px] font-bold">Delete trip history?</h2>}
      >
        <div className="space-y-4 pb-2">
          <p className="text-[14.5px] text-[var(--ink2)]">
            Remove this completed trip record? Your saved itinerary will remain intact.
          </p>
          <div className="flex gap-2.5">
            <Button variant="alt" onClick={() => setConfirmDeleteTrip(null)}>
              Keep
            </Button>
            <Button
              variant="danger"
              loading={deletingTrip}
              onClick={() => void handleDeleteCompletedTrip()}
            >
              Delete
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
