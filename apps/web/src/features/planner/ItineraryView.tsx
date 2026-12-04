'use client';

import type {
  Coordinates,
  Itinerary,
  ItineraryDraft,
  Taxonomy,
  WarningSchema,
} from '@travelbuddy/contracts';
import type { Static } from '@sinclair/typebox';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { MapView, type MapMarkerItem, type MapRouteLine } from '@/components/map/MapView';
import { Icon } from '@/components/svg/Icon';
import {
  AzulejoTile,
  BottomSheet,
  Button,
  IconButton,
  Note,
  ReasonBadge,
  useToast,
} from '@/components/ui';
import { api, isApiError, type RouteLeg, type RoutesResponse } from '@/lib/api';
import {
  buildItineraryInput,
  buildMapRoutesFromLegs,
  clearPlannerDraft,
  computeDayTotalDistanceM,
  decodeRouteGeometry,
  formatApiErrorMessage,
  formatDateRange,
  formatDistanceKm,
  formatLegDurationMin,
  formatPlaceSubtitle,
  getCachedTaxonomy,
  getPlannerDraft,
  makeIdempotencyKey,
  resolvePickChips,
  setCachedTaxonomy,
  setPlannerDraft,
  subscribePlannerDraft,
} from './draftStore';
import { ItineraryEditor } from './ItineraryEditor';

type DraftWarning = Static<typeof WarningSchema>;

function formatWarningText(warning: DraftWarning): string {
  if (warning.message) return warning.message;
  switch (warning.code) {
    case 'routing_estimated':
      return 'Road routing was unavailable for some legs; straight-line estimates are shown.';
    case 'fewer_places_than_requested':
      return 'Fewer matching places were available inside your radius than requested.';
    case 'group_only_fillers_used':
      return 'Some stops were filled from your broader place groups.';
    case 'outside_opening_hours':
      return 'Some stops may fall outside typical opening hours.';
  }
}

export interface ItineraryViewProps {
  mode: 'draft' | 'saved';
  itineraryId?: string;
}

/**
 * Shared Itinerary detail & draft preview view matching docs/designs/plan-trips.html Frame 3.
 * Renders MapLibre polylines (distinguishing road vs estimated), stop reasons (FR-103),
 * warnings, title editing, edit mode, save itinerary, and start live trip.
 */
export function ItineraryView({ mode, itineraryId }: ItineraryViewProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const storeDraft = useSyncExternalStore(
    subscribePlannerDraft,
    getPlannerDraft,
    () => null,
  );

  const [savedItinerary, setSavedItinerary] = useState<Itinerary | null>(null);
  const [routes, setRoutes] = useState<RoutesResponse | null>(null);
  const [draftLegPolylines, setDraftLegPolylines] = useState<Record<string, MapRouteLine>>({});
  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(() => getCachedTaxonomy());

  const [loading, setLoading] = useState(mode === 'saved');
  const [loadError, setLoadError] = useState<{ message: string; notFound?: boolean } | null>(null);

  const [activeDayNo, setActiveDayNo] = useState<number>(1);
  const [editingDraft, setEditingDraft] = useState(false);

  const [titleEditing, setTitleEditing] = useState(false);
  const [titleValue, setTitleValue] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);

  const [savingDraft, setSavingDraft] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; limitReached?: boolean } | null>(
    null,
  );

  const [dayPickerOpen, setDayPickerOpen] = useState(false);
  const [startingTrip, setStartingTrip] = useState(false);
  const [activeTripConflictId, setActiveTripConflictId] = useState<string | null>(null);
  const [startTripError, setStartTripError] = useState<string | null>(null);

  const itinerary: Itinerary | ItineraryDraft | null =
    mode === 'draft' ? storeDraft : savedItinerary;

  const loadSavedItinerary = useCallback(async () => {
    if (mode !== 'saved' || !itineraryId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const [item, routeData] = await Promise.all([
        api.itineraries.getById(itineraryId),
        api.itineraries.getRoutes(itineraryId).catch(() => null),
      ]);
      setSavedItinerary(item);
      setTitleValue(item.title ?? '');
      setRoutes(routeData);
      if (item.days[0]) {
        setActiveDayNo(item.days[0].dayNo);
      }
    } catch (err) {
      if (isApiError(err) && err.status === 404) {
        setLoadError({ message: 'Itinerary not found.', notFound: true });
      } else {
        setLoadError({ message: formatApiErrorMessage(err, 'Could not load itinerary.') });
      }
    } finally {
      setLoading(false);
    }
  }, [mode, itineraryId]);

  useEffect(() => {
    if (mode === 'saved') {
      void loadSavedItinerary();
    } else if (storeDraft) {
      setTitleValue(storeDraft.title ?? '');
      if (storeDraft.days[0]) {
        setActiveDayNo((prev) =>
          storeDraft.days.some((d) => d.dayNo === prev) ? prev : storeDraft.days[0]!.dayNo,
        );
      }
    }
  }, [mode, loadSavedItinerary, storeDraft]);

  useEffect(() => {
    if (taxonomy) return;
    const controller = new AbortController();
    void api.places
      .getTaxonomy(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setCachedTaxonomy(data);
          setTaxonomy(data);
        }
      })
      .catch(() => {
        // Optional enrichment; fallback labels handle missing taxonomy
      });
    return () => controller.abort();
  }, [taxonomy]);

  const activeDay = useMemo(() => {
    if (!itinerary) return undefined;
    return itinerary.days.find((d) => d.dayNo === activeDayNo) ?? itinerary.days[0];
  }, [itinerary, activeDayNo]);

  // Optional route geometry preview for unsaved draft legs (POST /v1/routes/directions)
  useEffect(() => {
    if (mode !== 'draft' || !activeDay || activeDay.stops.length < 2) return;
    let cancelled = false;

    const loadDraftLegs = async () => {
      for (let i = 0; i < activeDay.stops.length - 1; i++) {
        const from = activeDay.stops[i]!;
        const to = activeDay.stops[i + 1]!;
        const key = `${from.place.id}->${to.place.id}`;
        if (draftLegPolylines[key]) continue;
        if (from.legToNext?.source === 'estimated') continue;

        try {
          const dir = await api.routes.directions(from.place.location, to.place.location);
          if (cancelled) return;
          setDraftLegPolylines((prev) => ({
            ...prev,
            [key]: {
              id: `draft-leg-${activeDay.dayNo}-${i}`,
              coordinates: decodeRouteGeometry(dir.geometry, from.place.location, to.place.location),
              source: dir.source,
            },
          }));
        } catch {
          // Graceful fallback to straight-line geometry below
        }
      }
    };

    void loadDraftLegs();
    return () => {
      cancelled = true;
    };
  }, [mode, activeDay, draftLegPolylines]);

  const activeSavedLegs: RouteLeg[] | undefined = useMemo(() => {
    if (!routes || !activeDay) return undefined;
    return routes.days.find((d) => d.dayNo === activeDay.dayNo)?.legs;
  }, [routes, activeDay]);

  const mapMarkers: MapMarkerItem[] = useMemo(() => {
    if (!itinerary || !activeDay) return [];
    const items: MapMarkerItem[] = [
      {
        id: 'itinerary-start',
        lat: itinerary.start.lat,
        lng: itinerary.start.lng,
        kind: 'start',
      },
    ];
    for (const stop of activeDay.stops) {
      items.push({
        id: `stop-${stop.place.id}-${stop.position}`,
        lat: stop.place.location.lat,
        lng: stop.place.location.lng,
        kind: 'stop',
        stopNumber: stop.position,
        stopStatus: 'upcoming',
      });
    }
    return items;
  }, [itinerary, activeDay]);

  const mapRoutes: MapRouteLine[] = useMemo(() => {
    if (!activeDay || activeDay.stops.length < 2) return [];
    const coordsById = new Map<string, Coordinates>();
    for (const stop of activeDay.stops) {
      coordsById.set(stop.place.id, stop.place.location);
    }

    if (mode === 'saved' && activeSavedLegs && activeSavedLegs.length > 0) {
      return buildMapRoutesFromLegs(activeSavedLegs, coordsById, activeDay.dayNo);
    }

    const lines: MapRouteLine[] = [];
    for (let i = 0; i < activeDay.stops.length - 1; i++) {
      const from = activeDay.stops[i]!;
      const to = activeDay.stops[i + 1]!;
      const key = `${from.place.id}->${to.place.id}`;
      const cached = draftLegPolylines[key];
      if (cached) {
        lines.push(cached);
      } else {
        lines.push({
          id: `fallback-leg-${activeDay.dayNo}-${i}`,
          coordinates: [
            [from.place.location.lng, from.place.location.lat],
            [to.place.location.lng, to.place.location.lat],
          ],
          source: from.legToNext?.source ?? 'estimated',
        });
      }
    }
    return lines;
  }, [mode, activeDay, activeSavedLegs, draftLegPolylines]);

  if (mode === 'draft' && !storeDraft) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
        <header className="flex items-center gap-1 px-3 min-h-[52px] border-b border-[var(--line)]">
          <IconButton label="Back to planner" onClick={() => router.push('/plan')}>
            <Icon name="back" />
          </IconButton>
          <h1 className="text-[18px] font-semibold">Itinerary draft</h1>
        </header>
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center gap-4">
          <Note variant="info">
            No generated draft is active right now. Start a new trip plan to preview stops and
            routes.
          </Note>
          <Button fullWidth={false} onClick={() => router.push('/plan')}>
            Plan a trip
          </Button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] p-5 space-y-4" aria-label="Loading itinerary">
        <div className="h-[200px] rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
        <div className="h-8 w-2/3 rounded bg-[var(--bg2)] animate-pulse" />
        <div className="h-24 rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
        <div className="h-24 rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
      </div>
    );
  }

  if (loadError || !itinerary) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
        <header className="flex items-center gap-1 px-3 min-h-[52px] border-b border-[var(--line)]">
          <IconButton label="Back to trips" onClick={() => router.push('/trips')}>
            <Icon name="back" />
          </IconButton>
          <h1 className="text-[18px] font-semibold">Itinerary</h1>
        </header>
        <div className="p-5 space-y-4">
          <Note variant="err">{loadError?.message ?? 'Itinerary unavailable.'}</Note>
          <div className="flex gap-2.5">
            {!loadError?.notFound ? (
              <Button variant="alt" fullWidth={false} onClick={() => void loadSavedItinerary()}>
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

  if (mode === 'draft' && editingDraft) {
    return (
      <ItineraryEditor
        mode="draft"
        itinerary={itinerary}
        onUpdate={(next) => {
          setPlannerDraft(next as ItineraryDraft);
          setTitleValue(next.title ?? '');
        }}
        onDone={() => setEditingDraft(false)}
      />
    );
  }

  const pickChips = resolvePickChips(itinerary.picks, taxonomy);
  const warnings = mode === 'draft' ? (itinerary as ItineraryDraft).warnings : [];
  const hasEstimatedLeg =
    activeDay?.stops.some((s) => s.legToNext?.source === 'estimated') ||
    activeSavedLegs?.some((l) => l.source === 'estimated');

  const handleSaveTitle = async () => {
    const trimmed = titleValue.trim();
    if (mode === 'draft') {
      setPlannerDraft({
        ...(itinerary as ItineraryDraft),
        title: trimmed.length > 0 ? trimmed : null,
      });
      setTitleEditing(false);
      return;
    }

    setSavingTitle(true);
    try {
      const updated = await api.itineraries.patchTitle(
        (itinerary as Itinerary).id,
        trimmed.length > 0 ? trimmed : null,
      );
      setSavedItinerary(updated);
      setTitleValue(updated.title ?? '');
      setTitleEditing(false);
      showToast({ message: 'Title updated', icon: 'check', tone: 'ok' });
    } catch (err) {
      showToast({
        message: formatApiErrorMessage(err, 'Could not update title.'),
        icon: 'info',
        tone: 'err',
      });
    } finally {
      setSavingTitle(false);
    }
  };

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    setSaveError(null);
    try {
      const input = buildItineraryInput(itinerary, titleValue);
      const created = await api.itineraries.create(input, makeIdempotencyKey());
      clearPlannerDraft();
      showToast({ message: 'Itinerary saved', icon: 'bookmark', tone: 'ok' });
      router.push(`/itineraries/${created.id}`);
    } catch (err) {
      if (isApiError(err) && err.code === 'itinerary_limit_reached') {
        setSaveError({
          message:
            'You have reached the 50 saved itinerary limit. Delete an older itinerary from Trips to save this one.',
          limitReached: true,
        });
      } else {
        setSaveError({
          message: formatApiErrorMessage(err, 'Could not save itinerary. Please try again.'),
        });
      }
    } finally {
      setSavingDraft(false);
    }
  };

  const handleStartLiveTrip = async (dayNo: number) => {
    if (mode !== 'saved') return;
    setStartingTrip(true);
    setStartTripError(null);
    setActiveTripConflictId(null);
    try {
      const liveTrip = await api.liveTrips.start(
        { itineraryId: (itinerary as Itinerary).id, dayNo },
        makeIdempotencyKey(),
      );
      setDayPickerOpen(false);
      router.push(`/trips/${liveTrip.id}/live`);
    } catch (err) {
      if (isApiError(err) && err.code === 'trip_already_active') {
        setActiveTripConflictId(err.activeTripId ?? null);
        setStartTripError('You already have an active live trip in progress.');
        setDayPickerOpen(false);
      } else {
        setStartTripError(formatApiErrorMessage(err, 'Could not start live trip.'));
      }
    } finally {
      setStartingTrip(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
        {/* Top Map Header */}
        <div className="relative h-[220px]">
          <MapView
            center={{
              lat: activeDay?.stops[0]?.place.location.lat ?? itinerary.start.lat,
              lng: activeDay?.stops[0]?.place.location.lng ?? itinerary.start.lng,
            }}
            zoom={11.5}
            markers={mapMarkers}
            routes={mapRoutes}
          />
          <IconButton
            variant="fab"
            label={mode === 'draft' ? 'Back to planner' : 'Back to trips'}
            onClick={() => router.push(mode === 'draft' ? '/plan' : '/trips')}
            className="absolute top-3 left-3 z-10 !w-[36px] !h-[36px]"
          >
            <Icon name="back" size="sm" />
          </IconButton>
        </div>

        {/* Rounded Sheet Body */}
        <div className="relative z-[3] -mt-[22px] bg-[var(--bg)] border-t border-[var(--line)] rounded-t-[24px] pt-5 pb-6">
          <div className="px-5">
            {titleEditing ? (
              <div className="flex items-center gap-2 mb-1">
                <input
                  type="text"
                  maxLength={80}
                  value={titleValue}
                  onChange={(e) => setTitleValue(e.target.value)}
                  placeholder="Name your itinerary"
                  aria-label="Itinerary title"
                  className="flex-1 min-w-0 h-[38px] rounded-[8px] border border-[var(--line)] bg-[var(--bg)] px-3 text-[15px] font-medium text-[var(--tx)] focus:outline-none focus:border-[var(--tx)]"
                />
                <Button
                  size="sm"
                  fullWidth={false}
                  loading={savingTitle}
                  onClick={() => void handleSaveTitle()}
                >
                  Save
                </Button>
                <IconButton label="Cancel rename" onClick={() => setTitleEditing(false)}>
                  <Icon name="x" size="sm" />
                </IconButton>
              </div>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <h1 className="text-[20px] font-semibold leading-[1.2] tracking-[-0.02em] text-[var(--tx)]">
                  {titleValue.trim() || itinerary.title || 'Your Goa itinerary'}
                </h1>
                <IconButton
                  label="Edit itinerary title"
                  onClick={() => setTitleEditing(true)}
                  className="w-8 h-8 -mt-0.5 text-[var(--mu)]"
                >
                  <Icon name="pencil" size="sm" />
                </IconButton>
              </div>
            )}

            <p className="text-[12px] text-[var(--mu)] tn mt-1 mb-3">
              {formatDateRange(itinerary.startDate, itinerary.days.length)} · from{' '}
              {itinerary.start.label || 'Selected start'} · within{' '}
              {Math.round(itinerary.radiusM / 1000)} km
            </p>

            {pickChips.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {pickChips.map((chip) => (
                  <ReasonBadge
                    key={chip.key}
                    label={chip.label}
                    kind={chip.groupOnly ? 'group_only' : 'interest'}
                  />
                ))}
              </div>
            ) : null}

            {warnings.length > 0 ? (
              <div className="mt-3 space-y-2">
                {warnings.map((w, idx) => (
                  <Note key={`${w.code}-${idx}`} variant="warn">
                    {formatWarningText(w)}
                  </Note>
                ))}
              </div>
            ) : null}

            {hasEstimatedLeg && warnings.every((w) => w.code !== 'routing_estimated') ? (
              <Note variant="info" className="mt-3">
                Some travel legs show straight-line estimates while road routing is unavailable.
              </Note>
            ) : null}

            {saveError ? (
              <div className="mt-3 space-y-2">
                <Note variant="err">{saveError.message}</Note>
                {saveError.limitReached ? (
                  <Link
                    href="/trips"
                    className="inline-flex items-center justify-center h-[32px] px-3 rounded-[8px] bg-[var(--pri)] text-[var(--prt)] text-[13px] font-medium"
                  >
                    Manage saved trips
                  </Link>
                ) : null}
              </div>
            ) : null}

            {startTripError ? (
              <div className="mt-3 space-y-2">
                <Note variant="warn">{startTripError}</Note>
                {activeTripConflictId ? (
                  <Button
                    variant="primary"
                    size="sm"
                    fullWidth={false}
                    onClick={() => router.push(`/trips/${activeTripConflictId}/live`)}
                  >
                    <Icon name="nav" size="xs" />
                    Resume active trip
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* Day Selector Pills */}
          <div
            className="flex gap-2 px-5 mt-4 mb-2 overflow-x-auto no-scrollbar"
            role="tablist"
            aria-label="Itinerary days"
          >
            {itinerary.days.map((day) => {
              const on = day.dayNo === activeDay?.dayNo;
              const dayLegs = routes?.days.find((d) => d.dayNo === day.dayNo)?.legs;
              const totalM = computeDayTotalDistanceM(day.stops, dayLegs);
              return (
                <button
                  key={day.dayNo}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setActiveDayNo(day.dayNo)}
                  className={`flex-1 min-w-[110px] py-2 px-3 rounded-[11px] text-left border transition-colors ${
                    on
                      ? 'bg-[var(--pri)] text-[var(--prt)] border-[var(--pri)]'
                      : 'bg-[var(--surf)] text-[var(--tx)] border-[var(--line)]'
                  }`}
                >
                  <div className="text-[13px] font-semibold">Day {day.dayNo}</div>
                  <small
                    className={`block text-[11px] mt-[1px] tn ${
                      on ? 'opacity-80' : 'text-[var(--mu)]'
                    }`}
                  >
                    {day.stops.length} {day.stops.length === 1 ? 'stop' : 'stops'}
                    {totalM > 0 ? ` · ${formatDistanceKm(totalM)}` : ''}
                  </small>
                </button>
              );
            })}
          </div>

          {/* Stops Timeline (.stop / .rail) */}
          {activeDay ? (
            <div className="relative mt-2">
              {activeDay.stops.map((stop, idx) => {
                const nextStop = activeDay.stops[idx + 1];
                const savedLeg =
                  nextStop && activeSavedLegs
                    ? activeSavedLegs.find(
                        (l) => l.fromPlaceId === stop.place.id && l.toPlaceId === nextStop.place.id,
                      ) ?? activeSavedLegs[idx]
                    : undefined;
                const leg = savedLeg ?? stop.legToNext;
                const isEstimated = leg?.source === 'estimated';
                const isLast = idx === activeDay.stops.length - 1;

                return (
                  <React.Fragment key={`${stop.place.id}-${stop.position}`}>
                    <div className="grid grid-cols-[30px_1fr_auto] gap-3 px-5 py-3 items-start relative">
                      <div className="relative flex flex-col items-center">
                        <AzulejoTile position={stop.position} />
                      </div>
                      <div className="min-w-0">
                        <Link
                          href={`/places/${stop.place.id}`}
                          className="text-[15px] font-semibold leading-[1.3] text-[var(--tx)] hover:underline block"
                        >
                          {stop.place.name}
                        </Link>
                        <div className="text-[12px] text-[var(--mu)] mt-[2px] mb-1.5">
                          {formatPlaceSubtitle(stop.place)}
                        </div>
                        {stop.reason ? (
                          <ReasonBadge label={stop.reason.label} kind={stop.reason.kind} />
                        ) : null}
                      </div>
                      {stop.plannedMinutes ? (
                        <span className="text-[12px] text-[var(--mu)] flex items-center gap-1 tn">
                          <Icon name="clock" size="xs" />
                          {stop.plannedMinutes} min
                        </span>
                      ) : null}
                    </div>

                    {!isLast && leg ? (
                      <div className="relative pl-[62px] pr-5 h-[30px] flex items-center gap-1.5 text-[12px] text-[var(--mu)] tn">
                        <span
                          aria-hidden="true"
                          className={`absolute left-[34px] -top-2 -bottom-2 ${
                            isEstimated
                              ? 'border-l-2 border-dashed border-[var(--amb)]'
                              : 'border-l border-[var(--line)]'
                          }`}
                        />
                        <Icon
                          name="route"
                          size="xs"
                          className={isEstimated ? 'text-[var(--amb)]' : ''}
                        />
                        {isEstimated ? (
                          <span className="inline-flex items-center gap-1.5">
                            <span>
                              ~{formatLegDurationMin(leg.durationS)} min · ~
                              {formatDistanceKm(leg.distanceM)}
                            </span>
                            <span className="text-[11px] font-semibold px-1.5 py-[1px] rounded bg-[var(--warn-t)] text-[var(--warn)]">
                              ≈ estimate
                            </span>
                          </span>
                        ) : (
                          <span>
                            {formatLegDurationMin(leg.durationS)} min ·{' '}
                            {formatDistanceKm(leg.distanceM)} by road
                          </span>
                        )}
                      </div>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      {/* Sticky Footer Actions (.bar) */}
      <div className="flex-none px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-[var(--surf)] border-t border-[var(--line)] flex gap-2.5">
        {mode === 'draft' ? (
          <>
            <Button variant="alt" onClick={() => setEditingDraft(true)}>
              <Icon name="pencil" size="sm" />
              Edit
            </Button>
            <Button loading={savingDraft} onClick={() => void handleSaveDraft()}>
              <Icon name="bookmark" size="sm" />
              {savingDraft ? 'Saving…' : 'Save itinerary'}
            </Button>
          </>
        ) : (
          <>
            <Button
              variant="alt"
              onClick={() => router.push(`/itineraries/${(itinerary as Itinerary).id}/edit`)}
            >
              <Icon name="pencil" size="sm" />
              Edit
            </Button>
            <Button
              loading={startingTrip}
              onClick={() => {
                if (itinerary.days.length > 1) {
                  setDayPickerOpen(true);
                } else {
                  void handleStartLiveTrip(itinerary.days[0]?.dayNo ?? 1);
                }
              }}
            >
              <Icon name="nav" size="sm" />
              Start trip
            </Button>
          </>
        )}
      </div>

      {/* Multi-day Start Trip Day Picker */}
      <BottomSheet
        open={dayPickerOpen}
        onClose={() => setDayPickerOpen(false)}
        mode="modal"
        ariaLabel="Choose day to start live trip"
        header={
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-semibold text-[var(--tx)]">Which day are you starting?</h2>
            <IconButton label="Close day picker" onClick={() => setDayPickerOpen(false)}>
              <Icon name="x" size="sm" />
            </IconButton>
          </div>
        }
      >
        <div className="space-y-2 pb-2">
          {itinerary.days.map((day) => (
            <button
              key={day.dayNo}
              type="button"
              disabled={startingTrip}
              onClick={() => void handleStartLiveTrip(day.dayNo)}
              className="w-full flex items-center justify-between px-4 py-3 rounded-[var(--r)] bg-[var(--bg)] border border-[var(--line)] hover:bg-[var(--bg2)] text-left"
            >
              <div>
                <div className="text-[14px] font-medium text-[var(--tx)]">Day {day.dayNo}</div>
                <div className="text-[12px] text-[var(--mu)]">
                  {day.stops.length} stops · {day.stops[0]?.place.name ?? ''}
                </div>
              </div>
              <span className="font-medium text-[13px] text-[var(--tx)] px-2 py-1">Start</span>
            </button>
          ))}
        </div>
      </BottomSheet>
    </div>
  );
}
