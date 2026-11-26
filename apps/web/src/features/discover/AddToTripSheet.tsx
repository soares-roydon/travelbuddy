'use client';

import type { Itinerary } from '@travelbuddy/contracts';
import Link from 'next/link';
import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { Button, IconButton } from '@/components/ui/Button';
import { Note } from '@/components/ui/Note';
import { useToast } from '@/components/ui/Toast';
import { api, isApiError, type ItinerarySummary } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatApiError } from './utils';

const MAX_STOPS_PER_DAY = 8;

export interface AddToTripSheetProps {
  open: boolean;
  onClose: () => void;
  placeId: string;
  placeName: string;
  returnPath?: string;
}

/**
 * Modal sheet implementing FR-045 ("Add to trip" / Bookmark):
 * loads user's saved itineraries (GET /v1/itineraries), selects an itinerary & day,
 * and saves via PUT /v1/itineraries/{id} with If-Match concurrency header.
 */
export function AddToTripSheet({
  open,
  onClose,
  placeId,
  placeName,
  returnPath,
}: AddToTripSheetProps) {
  const { status: authStatus } = useAuth();
  const { showToast } = useToast();

  const [itineraries, setItineraries] = useState<ItinerarySummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingList, setLoadingList] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [selectedItinerary, setSelectedItinerary] = useState<Itinerary | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [selectedDayNo, setSelectedDayNo] = useState<number>(1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictLatest, setConflictLatest] = useState<Itinerary | null>(null);

  const loadItineraries = useCallback(async (cursor?: string) => {
    if (cursor) {
      setLoadingMore(true);
    } else {
      setLoadingList(true);
    }
    setError(null);

    try {
      const page = await api.itineraries.list({ limit: 20, cursor });
      setItineraries((prev) => (cursor ? [...prev, ...page.items] : page.items));
      setNextCursor(page.nextCursor);
    } catch (err) {
      setError(formatApiError(err, 'Could not load your saved trips.'));
    } finally {
      setLoadingList(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setSelectedItinerary(null);
      setConflictLatest(null);
      setError(null);
      return;
    }
    if (authStatus === 'authenticated') {
      void loadItineraries();
    }
  }, [open, authStatus, loadItineraries]);

  const handleSelectItinerary = async (itineraryId: string) => {
    setLoadingDetail(true);
    setError(null);
    setConflictLatest(null);
    try {
      const detail = await api.itineraries.getById(itineraryId);
      setSelectedItinerary(detail);
      setSelectedDayNo(detail.days[0]?.dayNo ?? 1);
    } catch (err) {
      setError(formatApiError(err, 'Could not load itinerary details.'));
    } finally {
      setLoadingDetail(false);
    }
  };

  const applyAddPlace = async (itinerary: Itinerary, dayNo: number) => {
    const targetDay = itinerary.days.find((d) => d.dayNo === dayNo);
    if (!targetDay) {
      setError('Selected day was not found in this itinerary.');
      return;
    }
    if (targetDay.stops.length >= MAX_STOPS_PER_DAY) {
      setError(`Day ${dayNo} already has the maximum of ${MAX_STOPS_PER_DAY} stops.`);
      return;
    }

    setSaving(true);
    setError(null);
    setConflictLatest(null);

    try {
      const updatedDays = itinerary.days.map((day) => ({
        dayNo: day.dayNo,
        stops:
          day.dayNo === dayNo
            ? [
                ...day.stops.map((s) => ({
                  placeId: s.place.id,
                  plannedMinutes: s.plannedMinutes,
                })),
                { placeId, plannedMinutes: null },
              ]
            : day.stops.map((s) => ({
                placeId: s.place.id,
                plannedMinutes: s.plannedMinutes,
              })),
      }));

      const saved = await api.itineraries.replace(itinerary.id, itinerary.version, {
        title: itinerary.title ?? undefined,
        start: itinerary.start,
        startDate: itinerary.startDate,
        radiusM: itinerary.radiusM,
        picks: itinerary.picks,
        days: updatedDays,
      });

      showToast({
        tone: 'ok',
        icon: 'check',
        message: `Added ${placeName} to Day ${dayNo} of ${saved.title ?? 'your trip'}.`,
      });
      onClose();
    } catch (err) {
      if (isApiError(err) && err.code === 'version_conflict') {
        const latest = err.latest as Itinerary | undefined;
        if (latest && Array.isArray(latest.days)) {
          setConflictLatest(latest);
        }
      }
      setError(formatApiError(err, 'Could not add place to itinerary.'));
    } finally {
      setSaving(false);
    }
  };

  const loginNext = returnPath ? `?next=${encodeURIComponent(returnPath)}` : '';

  return (
    <BottomSheet
      mode="modal"
      open={open}
      onClose={onClose}
      ariaLabel={`Add ${placeName} to trip`}
      header={
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-[family-name:var(--f-d)] text-[20px] leading-[1.15] font-bold">
              Add to trip
            </h2>
            <p className="text-[12.5px] text-[var(--ink2)] mt-0.5 truncate">{placeName}</p>
          </div>
          <IconButton label="Close add to trip sheet" onClick={onClose}>
            <Icon name="x" size="md" />
          </IconButton>
        </div>
      }
    >
      <div className="pb-4 space-y-3">
        {error ? (
          <Note variant="err">
            <div className="space-y-2">
              <p>{error}</p>
              {conflictLatest ? (
                <Button
                  size="sm"
                  variant="alt"
                  fullWidth={false}
                  onClick={() => {
                    setSelectedItinerary(conflictLatest);
                    setConflictLatest(null);
                    setError(null);
                  }}
                >
                  Load latest version (v{conflictLatest.version})
                </Button>
              ) : null}
            </div>
          </Note>
        ) : null}

        {authStatus === 'loading' ? (
          <div className="py-6 text-center text-[13px] text-[var(--ink2)]">Checking session…</div>
        ) : authStatus === 'unauthenticated' ? (
          <div className="space-y-4 py-2">
            <Note variant="info">
              Sign in to save places into one of your Goa itineraries.
            </Note>
            <div className="flex gap-2.5">
              <Link
                href={`/login${loginNext}`}
                className="flex-1 h-[50px] rounded-[14px] bg-[var(--azul)] text-white font-bold text-[15px] inline-flex items-center justify-center"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="flex-1 h-[50px] rounded-[14px] bg-[var(--paper)] text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] font-bold text-[15px] inline-flex items-center justify-center"
              >
                Create account
              </Link>
            </div>
          </div>
        ) : selectedItinerary ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedItinerary(null);
                  setError(null);
                  setConflictLatest(null);
                }}
                className="inline-flex items-center gap-1 text-[13px] font-bold text-[var(--azul)]"
              >
                <Icon name="back" size="xs" /> All itineraries
              </button>
              <span className="text-[12px] text-[var(--ink3)]">v{selectedItinerary.version}</span>
            </div>

            <div className="rounded-2xl border border-[var(--line)] p-3.5 bg-[var(--salt)]">
              <div className="font-[family-name:var(--f-d)] font-bold text-[16px]">
                {selectedItinerary.title ?? 'Goa Itinerary'}
              </div>
              <div className="text-[12.5px] text-[var(--ink2)] mt-0.5">
                Starts {selectedItinerary.startDate} · {selectedItinerary.days.length}{' '}
                {selectedItinerary.days.length === 1 ? 'day' : 'days'}
              </div>
            </div>

            <div>
              <div className="text-[13px] font-semibold text-[var(--ink2)] mb-2">Choose a day</div>
              <div className="space-y-2">
                {selectedItinerary.days.map((day) => {
                  const full = day.stops.length >= MAX_STOPS_PER_DAY;
                  const alreadyInDay = day.stops.some((s) => s.place.id === placeId);
                  const active = selectedDayNo === day.dayNo;

                  return (
                    <button
                      key={day.dayNo}
                      type="button"
                      disabled={full}
                      onClick={() => setSelectedDayNo(day.dayNo)}
                      className={`w-full text-left px-3.5 py-3 rounded-[14px] border transition-colors flex items-center justify-between gap-3 ${
                        active
                          ? 'border-[var(--azul)] bg-[var(--azul-t)]/50'
                          : 'border-[var(--line)] bg-white'
                      } disabled:opacity-50 disabled:cursor-not-allowed`}
                    >
                      <div>
                        <div className="font-bold text-[14px] text-[var(--ink)]">
                          Day {day.dayNo} · {day.date}
                        </div>
                        <div className="text-[12px] text-[var(--ink2)]">
                          {day.stops.length}/{MAX_STOPS_PER_DAY} stops
                          {alreadyInDay ? ' · Already in this day' : ''}
                          {full ? ' · Full' : ''}
                        </div>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-full border-2 grid place-items-center ${
                          active ? 'border-[var(--azul)] bg-[var(--azul)] text-white' : 'border-[var(--line)]'
                        }`}
                      >
                        {active ? <Icon name="check" size="xs" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <Button
              loading={saving}
              onClick={() => void applyAddPlace(selectedItinerary, selectedDayNo)}
            >
              {saving ? 'Adding to trip…' : `Add to Day ${selectedDayNo}`}
            </Button>
          </div>
        ) : loadingList || loadingDetail ? (
          <div className="space-y-2.5 py-2" aria-label="Loading itineraries">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-16 rounded-2xl bg-[var(--salt)] animate-pulse" />
            ))}
          </div>
        ) : itineraries.length === 0 ? (
          <div className="space-y-3 py-2">
            <Note variant="info">
              You do not have any saved itineraries yet. Generate a Goa trip first, then add places to it.
            </Note>
            <Link
              href="/plan"
              onClick={onClose}
              className="h-[50px] w-full rounded-[14px] bg-[var(--azul)] text-white font-bold text-[15px] inline-flex items-center justify-center"
            >
              Plan a trip
            </Link>
          </div>
        ) : (
          <div className="space-y-2">
            {itineraries.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleSelectItinerary(item.id)}
                className="w-full text-left px-4 py-3.5 rounded-2xl border border-[var(--line)] bg-white hover:bg-[var(--salt)] transition-colors flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-[family-name:var(--f-d)] font-bold text-[15.5px] text-[var(--ink)] truncate">
                    {item.title ?? 'Goa Itinerary'}
                  </div>
                  <div className="text-[12.5px] text-[var(--ink2)] mt-0.5">
                    {item.startDate} · {item.dayCount} {item.dayCount === 1 ? 'day' : 'days'} ·{' '}
                    {item.stopCount} stops
                  </div>
                </div>
                <Icon name="next" size="sm" className="text-[var(--ink3)]" />
              </button>
            ))}

            {nextCursor ? (
              <Button
                variant="alt"
                size="sm"
                loading={loadingMore}
                onClick={() => void loadItineraries(nextCursor)}
              >
                {loadingMore ? 'Loading…' : 'Load more trips'}
              </Button>
            ) : null}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
