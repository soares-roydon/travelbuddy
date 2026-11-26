'use client';

import type { LiveTrip } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import {
  AzulejoTile,
  BottomSheet,
  Button,
  IconButton,
  Note,
  useToast,
} from '@/components/ui';
import { api, isApiError } from '@/lib/api';
import {
  formatApiErrorMessage,
  formatDateTimeShort,
  formatDurationBetween,
  formatPlaceSubtitle,
  formatTimeOnly,
} from '@/features/planner/draftStore';

export interface TripDetailViewProps {
  tripId: string;
}

/**
 * Completed trip history detail (/trips/[id]).
 * Displays stop statuses and visit timestamps only — never coordinates (FR-072, OI-015, BR-019, NFR-032).
 */
export function TripDetailView({ tripId }: TripDetailViewProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [trip, setTrip] = useState<LiveTrip | null>(null);
  const [itineraryTitle, setItineraryTitle] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; notFound?: boolean } | null>(null);

  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadTrip = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.liveTrips.getById(tripId);
      setTrip(data);
      void api.itineraries
        .getById(data.itineraryId)
        .then((it) => {
          if (it.title) setItineraryTitle(it.title);
        })
        .catch(() => {
          // Optional title; original itinerary may have been deleted
        });
    } catch (err) {
      if (isApiError(err) && err.status === 404) {
        setError({ message: 'Trip record not found.', notFound: true });
      } else {
        setError({ message: formatApiErrorMessage(err, 'Could not load trip details.') });
      }
    } finally {
      setLoading(false);
    }
  }, [tripId]);

  useEffect(() => {
    void loadTrip();
  }, [loadTrip]);

  const handleDelete = async () => {
    if (!trip) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.liveTrips.remove(trip.id);
      showToast({ message: 'Trip history deleted', icon: 'trash', tone: 'info' });
      router.push('/trips');
    } catch (err) {
      if (isApiError(err) && err.code === 'trip_still_active') {
        setDeleteError('Active trips cannot be deleted. End the trip first.');
      } else {
        setDeleteError(formatApiErrorMessage(err, 'Could not delete trip.'));
      }
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)] p-5 space-y-4" aria-label="Loading trip summary">
        <div className="h-10 w-1/2 rounded bg-[var(--line)] animate-pulse" />
        <div className="grid grid-cols-3 gap-2.5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 rounded-[16px] bg-[var(--line)] animate-pulse" />
          ))}
        </div>
        <div className="h-44 rounded-[20px] bg-[var(--line)] animate-pulse" />
      </div>
    );
  }

  if (error || !trip) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
        <header className="flex items-center gap-1 px-[10px] pl-[6px] min-h-[54px]">
          <IconButton label="Back to trips" onClick={() => router.push('/trips')}>
            <Icon name="back" />
          </IconButton>
          <h1 className="text-[20px] font-bold">Trip summary</h1>
        </header>
        <div className="p-5 space-y-4">
          <Note variant="err">{error?.message ?? 'Trip not found.'}</Note>
          <div className="flex gap-2.5">
            {!error?.notFound ? (
              <Button variant="alt" fullWidth={false} onClick={() => void loadTrip()}>
                Retry
              </Button>
            ) : null}
            <Button fullWidth={false} onClick={() => router.push('/trips')}>
              Back to Trips
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const visitedCount = trip.stops.filter((s) => s.status === 'visited').length;
  const skippedCount = trip.stops.filter((s) => s.status === 'skipped').length;
  const isActive = trip.status === 'active';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-1 px-[10px] pl-[6px] min-h-[54px] flex-none">
        <IconButton label="Back to trips" onClick={() => router.push('/trips')}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-[20px] font-bold flex-1 leading-[1.1]">Trip summary</h1>
        {!isActive ? (
          <IconButton
            label="Delete trip history"
            onClick={() => {
              setDeleteError(null);
              setDeleteDialogOpen(true);
            }}
            className="text-[var(--lat)]"
          >
            <Icon name="trash" size="sm" />
          </IconButton>
        ) : null}
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-5 pb-8 space-y-4">
        {isActive ? (
          <Note variant="info">
            <div className="flex items-center justify-between gap-2">
              <span>This trip is still active.</span>
              <Link href={`/trips/${trip.id}/live`} className="font-bold underline">
                Resume live trip
              </Link>
            </div>
          </Note>
        ) : null}

        <div className="bg-white rounded-[20px] p-4 shadow-[0_0_0_1px_var(--line)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[20px] font-bold leading-tight">
                {itineraryTitle || `Goa trip · Day ${trip.dayNo}`}
              </h2>
              <p className="text-[13px] text-[var(--ink2)] tn mt-1">
                Day {trip.dayNo} · Started {formatDateTimeShort(trip.startedAt)}
              </p>
              {trip.endedAt ? (
                <p className="text-[12.5px] text-[var(--ink3)] tn">
                  Ended {formatDateTimeShort(trip.endedAt)}
                </p>
              ) : null}
            </div>
            <span
              className={`text-[11.5px] font-bold px-[9px] py-[3px] rounded-[9px] whitespace-nowrap ${
                isActive
                  ? 'bg-[var(--mango-t)] text-[var(--mango-d)]'
                  : 'bg-[var(--palm-t)] text-[var(--palm)]'
              }`}
            >
              {isActive ? 'Live now' : 'Completed'}
            </span>
          </div>
        </div>

        {/* Summary Stats */}
        <div className="flex gap-2.5">
          <div className="flex-1 text-center py-3 px-1.5 rounded-[16px] bg-white shadow-[0_0_0_1px_var(--line)]">
            <b className="block font-[family-name:var(--f-d)] text-[24px] font-bold text-[var(--azul-d)] tn">
              {visitedCount}
            </b>
            <small className="text-[12px] text-[var(--ink2)]">Visited</small>
          </div>
          <div className="flex-1 text-center py-3 px-1.5 rounded-[16px] bg-white shadow-[0_0_0_1px_var(--line)]">
            <b className="block font-[family-name:var(--f-d)] text-[24px] font-bold text-[var(--azul-d)] tn">
              {skippedCount}
            </b>
            <small className="text-[12px] text-[var(--ink2)]">Skipped</small>
          </div>
          <div className="flex-1 text-center py-3 px-1.5 rounded-[16px] bg-white shadow-[0_0_0_1px_var(--line)]">
            <b className="block font-[family-name:var(--f-d)] text-[20px] font-bold text-[var(--azul-d)] tn leading-[28px]">
              {formatDurationBetween(trip.startedAt, trip.endedAt)}
            </b>
            <small className="text-[12px] text-[var(--ink2)]">Duration</small>
          </div>
        </div>

        {/* Stops Status Timeline (no coordinates per FR-072) */}
        <div>
          <h3 className="text-[16px] font-bold mb-2">Stops</h3>
          <div className="bg-white rounded-[20px] shadow-[0_0_0_1px_var(--line)] divide-y divide-[var(--line)]">
            {trip.stops.map((stop) => {
              const statusText =
                stop.status === 'visited'
                  ? stop.visitedAt
                    ? `Visited at ${formatTimeOnly(stop.visitedAt)}${
                        stop.visitedBy ? ` (${stop.visitedBy})` : ''
                      }`
                    : 'Visited'
                  : stop.status === 'skipped'
                    ? 'Skipped'
                    : stop.status === 'current'
                      ? 'Current stop'
                      : 'Not visited';

              return (
                <div key={stop.id} className="flex items-start gap-3 px-4 py-3.5">
                  <AzulejoTile position={stop.position} state={stop.status} />
                  <div className="flex-1 min-w-0">
                    <Link
                      href={`/places/${stop.placeId}`}
                      className="font-[family-name:var(--f-d)] text-[16px] font-bold leading-[1.2] hover:underline block"
                    >
                      {stop.place.name}
                    </Link>
                    <div className="text-[13px] text-[var(--ink2)] mt-0.5">
                      {formatPlaceSubtitle(stop.place)}
                    </div>
                    <div
                      className={`text-[12.5px] font-semibold mt-1 tn ${
                        stop.status === 'visited'
                          ? 'text-[var(--palm)]'
                          : stop.status === 'skipped'
                            ? 'text-[var(--lat)]'
                            : 'text-[var(--ink3)]'
                      }`}
                    >
                      {statusText}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <Link
          href={`/itineraries/${trip.itineraryId}`}
          className="inline-flex items-center justify-center w-full h-[46px] rounded-[14px] bg-white text-[var(--azul)] font-bold text-[14.5px] shadow-[inset_0_0_0_1.5px_var(--azul-m)]"
        >
          View original itinerary
        </Link>
      </div>

      {/* Delete Confirmation */}
      <BottomSheet
        open={deleteDialogOpen}
        onClose={() => setDeleteDialogOpen(false)}
        mode="modal"
        ariaLabel="Confirm delete trip history"
        header={<h2 className="text-[20px] font-bold">Delete trip history?</h2>}
      >
        <div className="space-y-3 pb-2">
          <p className="text-[14.5px] text-[var(--ink2)]">
            Permanently remove this trip record from your history?
          </p>
          {deleteError ? <Note variant="err">{deleteError}</Note> : null}
          <div className="flex gap-2.5">
            <Button variant="alt" onClick={() => setDeleteDialogOpen(false)}>
              Keep
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void handleDelete()}>
              Delete
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
