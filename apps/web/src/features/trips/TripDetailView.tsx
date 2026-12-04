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
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] p-5 space-y-4" aria-label="Loading trip summary">
        <div className="h-10 w-1/2 rounded bg-[var(--bg2)] animate-pulse" />
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-20 rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
          ))}
        </div>
        <div className="h-44 rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
      </div>
    );
  }

  if (error || !trip) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
        <header className="flex items-center gap-1 px-3 min-h-[52px] border-b border-[var(--line)]">
          <IconButton label="Back to trips" onClick={() => router.push('/trips')}>
            <Icon name="back" />
          </IconButton>
          <h1 className="text-[18px] font-semibold">Trip summary</h1>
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
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-1 px-3 min-h-[52px] flex-none border-b border-[var(--line)]">
        <IconButton label="Back to trips" onClick={() => router.push('/trips')}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-[18px] font-semibold tracking-[-0.015em] flex-1 leading-[1.1]">
          Trip summary
        </h1>
        {!isActive ? (
          <IconButton
            label="Delete trip history"
            onClick={() => {
              setDeleteError(null);
              setDeleteDialogOpen(true);
            }}
            className="text-[var(--bad)]"
          >
            <Icon name="trash" size="sm" />
          </IconButton>
        ) : null}
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pt-3 pb-8 space-y-3.5">
        {isActive ? (
          <Note variant="info">
            <div className="flex items-center justify-between gap-2">
              <span>This trip is still active.</span>
              <Link href={`/trips/${trip.id}/live`} className="font-semibold underline">
                Resume live trip
              </Link>
            </div>
          </Note>
        ) : null}

        <div className="bg-[var(--bg)] rounded-[var(--r)] p-4 border border-[var(--line)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[18px] font-semibold tracking-[-0.015em] leading-tight">
                {itineraryTitle || `Goa trip · Day ${trip.dayNo}`}
              </h2>
              <p className="text-[12.5px] text-[var(--mu)] tn mt-1">
                Day {trip.dayNo} · Started {formatDateTimeShort(trip.startedAt)}
              </p>
              {trip.endedAt ? (
                <p className="text-[12px] text-[var(--mu)] tn">
                  Ended {formatDateTimeShort(trip.endedAt)}
                </p>
              ) : null}
            </div>
            <span
              className={`text-[11px] font-semibold px-[9px] py-[2px] rounded-full whitespace-nowrap ${
                isActive
                  ? 'bg-[var(--warn-t)] text-[var(--warn)]'
                  : 'bg-[var(--ok-t)] text-[var(--ok)]'
              }`}
            >
              {isActive ? 'Live now' : 'Completed'}
            </span>
          </div>
        </div>

        {/* Summary Stats */}
        <div className="grid grid-cols-3 gap-2">
          <div className="text-center py-3 px-2 rounded-[var(--r)] bg-[var(--surf)] border border-[var(--line)]">
            <b className="block text-[20px] font-bold tracking-[-0.02em] text-[var(--tx)] tn">
              {visitedCount}
            </b>
            <small className="text-[11px] text-[var(--mu)]">Visited</small>
          </div>
          <div className="text-center py-3 px-2 rounded-[var(--r)] bg-[var(--surf)] border border-[var(--line)]">
            <b className="block text-[20px] font-bold tracking-[-0.02em] text-[var(--tx)] tn">
              {skippedCount}
            </b>
            <small className="text-[11px] text-[var(--mu)]">Skipped</small>
          </div>
          <div className="text-center py-3 px-2 rounded-[var(--r)] bg-[var(--surf)] border border-[var(--line)]">
            <b className="block text-[18px] font-bold tracking-[-0.02em] text-[var(--tx)] tn leading-[28px]">
              {formatDurationBetween(trip.startedAt, trip.endedAt)}
            </b>
            <small className="text-[11px] text-[var(--mu)]">Duration</small>
          </div>
        </div>

        {/* Stops Status Timeline (no coordinates per FR-072) */}
        <div>
          <h3 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)] mb-2">
            Stops
          </h3>
          <div className="bg-[var(--surf)] rounded-[var(--r)] border border-[var(--line)] divide-y divide-[var(--line)]">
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
                <div key={stop.id} className="flex items-start gap-3 px-3.5 py-3">
                  <AzulejoTile position={stop.position} state={stop.status} />
                  <div className="flex-1 min-w-0">
                    <Link
                      href={`/places/${stop.placeId}`}
                      className="text-[14px] font-semibold leading-[1.25] hover:underline block text-[var(--tx)]"
                    >
                      {stop.place.name}
                    </Link>
                    <div className="text-[12px] text-[var(--mu)] mt-0.5">
                      {formatPlaceSubtitle(stop.place)}
                    </div>
                    <div
                      className={`text-[12px] font-medium mt-1 tn ${
                        stop.status === 'visited'
                          ? 'text-[var(--ok)]'
                          : stop.status === 'skipped'
                            ? 'text-[var(--bad)]'
                            : 'text-[var(--mu)]'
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
          className="inline-flex items-center justify-center w-full h-[40px] rounded-[10px] bg-[var(--bg)] text-[var(--tx)] font-medium text-[13.5px] border border-[var(--line)] hover:bg-[var(--bg2)]"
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
        header={<h2 className="text-[18px] font-semibold">Delete trip history?</h2>}
      >
        <div className="space-y-3 pb-2">
          <p className="text-[14px] text-[var(--mu)]">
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
