'use client';

import type {
  AlternativeResult,
  Coordinates,
  LiveTrip,
  LiveTripStop,
} from '@travelbuddy/contracts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GOA_DEFAULT_CENTER, MapView, type MapMarkerItem } from '@/components/map/MapView';
import { Icon } from '@/components/svg/Icon';
import {
  BottomSheet,
  Button,
  Chip,
  IconButton,
  mergePlaceRatings,
  Note,
  PlaceImage,
  RatingBadge,
  ReasonBadge,
  TextButton,
} from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import {
  deriveSceneName,
  estimateDurationFromMeters,
  formatDistance,
  formatDuration,
} from './geometry';
import type { TransientPosition } from './useLiveLocation';
import { WsRequestError } from './useLiveTripSocket';

export type AlternativesViewMode = 'results' | 'picker';
type FilterTab = 'interests' | 'groups' | 'all';

const RADIUS_OPTIONS_M = [1000, 3000, 5000, 10000] as const;

export interface AlternativesViewProps {
  trip: LiveTrip;
  currentStop: LiveTripStop | null;
  livePosition: TransientPosition | null;
  isSharingLocation: boolean;
  isWsConnected: boolean;
  initialMode: AlternativesViewMode;
  requestAlternativesWs: (params: {
    limit?: number;
    groupIds?: string[];
    interestIds?: string[];
    maxStraightLineM?: number;
  }) => Promise<AlternativeResult[]>;
  onTripUpdated: (trip: LiveTrip) => void;
  onRequestEnableGps: () => void;
  onClose: () => void;
}

function parseBboxCenter(bbox: string): Coordinates | null {
  const parts = bbox.split(',').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [west, south, east, north] = parts;
  return {
    lat: (south + north) / 2,
    lng: (west + east) / 2,
  };
}

function nextIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `alt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Nearby alternatives sheet & no-GPS map picker fallback (FR-074..083, FR-098, BR-014, BR-017, AC-014, AC-015).
 * All picked coordinates stay strictly in transient React state and are never persisted or logged (BR-019).
 */
export function AlternativesView({
  trip,
  currentStop,
  livePosition,
  isSharingLocation,
  isWsConnected,
  initialMode,
  requestAlternativesWs,
  onTripUpdated,
  onRequestEnableGps,
  onClose,
}: AlternativesViewProps) {
  const defaultOrigin = useMemo<Coordinates>(() => {
    if (livePosition) {
      return { lat: livePosition.lat, lng: livePosition.lng };
    }
    if (currentStop) {
      return currentStop.place.location;
    }
    if (trip.stops[0]) {
      return trip.stops[0].place.location;
    }
    return { lat: GOA_DEFAULT_CENTER.lat, lng: GOA_DEFAULT_CENTER.lng };
  }, [livePosition, currentStop, trip.stops]);

  const [mode, setMode] = useState<AlternativesViewMode>(initialMode);
  const [pickedOrigin, setPickedOrigin] = useState<Coordinates>(defaultOrigin);
  const [originSource, setOriginSource] = useState<'gps' | 'picker'>(
    initialMode === 'picker' ? 'picker' : livePosition ? 'gps' : 'picker',
  );
  const [radiusM, setRadiusM] = useState<number>(3000);
  const [hideVisited, setHideVisited] = useState(true);
  const [filterTab, setFilterTab] = useState<FilterTab>('interests');

  const [items, setItems] = useState<AlternativeResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);

  const initialFetchRanRef = useRef(false);

  const visitedPlaceIds = useMemo(
    () => new Set(trip.stops.filter((s) => s.status === 'visited').map((s) => s.placeId)),
    [trip.stops],
  );

  const runSearch = useCallback(
    async (opts: { useWs: boolean; origin: Coordinates; maxStraightLineM: number }) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        let results: AlternativeResult[];
        if (opts.useWs && isWsConnected && isSharingLocation && livePosition) {
          try {
            results = await requestAlternativesWs({
              limit: 10,
              maxStraightLineM: opts.maxStraightLineM,
            });
            setOriginSource('gps');
          } catch (wsErr) {
            if (wsErr instanceof WsRequestError && wsErr.code === 'no_position') {
              // Server had no fresh fix (< 2 min): fall back to REST with livePosition if available, else map picker
              if (livePosition) {
                const res = await api.liveTrips.searchAlternatives(trip.id, {
                  origin: { lat: livePosition.lat, lng: livePosition.lng },
                  limit: 10,
                  maxStraightLineM: opts.maxStraightLineM,
                });
                results = res.items;
                setOriginSource('gps');
              } else {
                setMode('picker');
                setLoading(false);
                return;
              }
            } else {
              // WS unavailable / service_unavailable -> seamless REST fallback (FR-096)
              const res = await api.liveTrips.searchAlternatives(trip.id, {
                origin: opts.origin,
                limit: 10,
                maxStraightLineM: opts.maxStraightLineM,
              });
              results = res.items;
              setOriginSource(livePosition && isSharingLocation ? 'gps' : 'picker');
            }
          }
        } else {
          const res = await api.liveTrips.searchAlternatives(trip.id, {
            origin: opts.origin,
            limit: 10,
            maxStraightLineM: opts.maxStraightLineM,
          });
          results = res.items;
          setOriginSource(opts.useWs && livePosition ? 'gps' : 'picker');
        }

        setItems(results);
        setSelectedPlaceId(results[0]?.place.id ?? null);
        setMode('results');
      } catch (err) {
        if (err instanceof ApiError) {
          setErrorMsg(err.detail);
        } else {
          setErrorMsg('Unable to load nearby alternatives. Please try again.');
        }
      } finally {
        setLoading(false);
      }
    },
    [
      trip.id,
      isWsConnected,
      isSharingLocation,
      livePosition,
      requestAlternativesWs,
    ],
  );

  useEffect(() => {
    if (initialMode === 'results' && !initialFetchRanRef.current) {
      initialFetchRanRef.current = true;
      void runSearch({
        useWs: true,
        origin: defaultOrigin,
        maxStraightLineM: 5000,
      });
    }
  }, [initialMode, defaultOrigin, runSearch]);

  // Reset filter gracefully if current filter yields nothing while results exist
  const filteredItems = useMemo(() => {
    const base = hideVisited
      ? items.filter((item) => !visitedPlaceIds.has(item.place.id))
      : items;

    if (filterTab === 'interests') {
      const interestMatches = base.filter((item) => item.reason.kind === 'interest');
      // If user has only group/other results, don't trap them in a false empty screen unless they explicitly toggled
      return interestMatches.length > 0 ? interestMatches : base;
    }

    if (filterTab === 'groups') {
      const groupMatches = base.filter(
        (item) => item.reason.kind === 'all_in_group' || item.reason.kind === 'group_only',
      );
      return groupMatches;
    }

    return base;
  }, [items, hideVisited, visitedPlaceIds, filterTab]);

  const handleApply = async (alt: AlternativeResult, applyMode: 'replace' | 'add') => {
    const key = `${alt.place.id}:${applyMode}`;
    setApplyingKey(key);
    setErrorMsg(null);
    try {
      const updated = await api.liveTrips.applyAlternative(
        trip.id,
        {
          placeId: alt.place.id,
          mode: applyMode,
          ...(applyMode === 'replace' && currentStop ? { replaceStopId: currentStop.id } : {}),
          expectedVersion: trip.version,
        },
        nextIdempotencyKey(),
      );
      onTripUpdated(updated);
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'version_conflict' && err.latest) {
        onTripUpdated(err.latest as LiveTrip);
        setErrorMsg('Your trip changed just now. We synced the latest version—tap again to apply.');
      } else if (err instanceof ApiError) {
        setErrorMsg(err.detail);
      } else {
        setErrorMsg('Could not update trip with this alternative. Please try again.');
      }
    } finally {
      setApplyingKey(null);
    }
  };

  if (mode === 'picker') {
    const pickerMarkers: MapMarkerItem[] = [
      {
        id: 'picked-origin',
        lat: pickedOrigin.lat,
        lng: pickedOrigin.lng,
        kind: 'start',
      },
      ...(currentStop
        ? [
            {
              id: `stop-${currentStop.id}`,
              lat: currentStop.place.location.lat,
              lng: currentStop.place.location.lng,
              kind: 'stop' as const,
              stopNumber: currentStop.position,
              stopStatus: currentStop.status,
            },
          ]
        : []),
    ];

    return (
      <div className="relative flex-1 flex flex-col min-h-0 bg-[var(--bg2)] text-[var(--tx)] overflow-hidden">
        <div className="relative flex-1 min-h-[380px]">
          <MapView
            center={pickedOrigin}
            zoom={13}
            markers={pickerMarkers}
            onBoundsChange={(bbox) => {
              const nextCenter = parseBboxCenter(bbox);
              if (nextCenter) setPickedOrigin(nextCenter);
            }}
            onMapClick={(coords) => setPickedOrigin(coords)}
          />

          {/* Centered map picker pin matching docs/designs/new/travelbuddy.html */}
          <div
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-full z-[5] drop-shadow-[0_4px_6px_rgba(0,0,0,0.28)]"
            aria-hidden="true"
          >
            <svg width="36" height="46" viewBox="0 0 24 31">
              <path
                d="M12 30S22 20 22 11A10 10 0 0 0 2 11C2 20 12 30 12 30Z"
                fill="var(--pri)"
                stroke="var(--prt)"
                strokeWidth="1.6"
              />
              <circle cx="12" cy="11" r="3.6" fill="var(--prt)" />
            </svg>
          </div>

          <div className="absolute top-3 left-3 right-3 z-10 flex items-start gap-2.5">
            <IconButton variant="fab" label="Back to live trip" onClick={onClose}>
              <Icon name="back" size="md" />
            </IconButton>
            <Note
              variant="warn"
              icon="pin"
              className="flex-1 shadow-[0_2px_10px_rgba(0,0,0,0.08)] py-[8px] px-3"
            >
              Location is off. Move the map to choose where to look.
            </Note>
          </div>
        </div>

        <BottomSheet className="pb-6">
          <div className="pt-1 pb-2">
            <h2 className="text-[18px] font-semibold tracking-[-0.015em] leading-[1.2] text-[var(--tx)]">
              {currentStop?.place.locality
                ? `Near ${currentStop.place.locality}`
                : 'Choose a spot on the map'}
            </h2>
            <p className="text-[12px] text-[var(--mu)] mt-0.5 mb-3">
              Nothing is saved about the spot you pick.
            </p>

            {errorMsg ? (
              <Note variant="err" className="mb-3">
                {errorMsg}
              </Note>
            ) : null}

            <div className="text-[12px] font-medium text-[var(--mu)] mb-1.5">
              Search radius
            </div>
            <div className="flex flex-wrap gap-2 mb-3.5" role="group" aria-label="Search radius">
              {RADIUS_OPTIONS_M.map((opt) => (
                <Chip
                  key={opt}
                  active={radiusM === opt}
                  onClick={() => setRadiusM(opt)}
                >
                  {opt / 1000} km
                </Chip>
              ))}
            </div>

            <Button
              loading={loading}
              onClick={() =>
                void runSearch({
                  useWs: false,
                  origin: pickedOrigin,
                  maxStraightLineM: radiusM,
                })
              }
            >
              Show alternatives from here
            </Button>

            <div className="text-center mt-1">
              <TextButton
                onClick={() => {
                  onRequestEnableGps();
                  if (livePosition) {
                    void runSearch({
                      useWs: true,
                      origin: { lat: livePosition.lat, lng: livePosition.lng },
                      maxStraightLineM: radiusM,
                    });
                  }
                }}
              >
                Turn on location in settings
              </TextButton>
            </div>
          </div>
        </BottomSheet>
      </div>
    );
  }

  const activeOrigin =
    originSource === 'gps' && livePosition
      ? { lat: livePosition.lat, lng: livePosition.lng }
      : pickedOrigin;

  const resultMarkers: MapMarkerItem[] = [
    {
      id: 'search-origin',
      lat: activeOrigin.lat,
      lng: activeOrigin.lng,
      kind: originSource === 'gps' ? 'user' : 'start',
    },
    ...(currentStop
      ? [
          {
            id: `stop-${currentStop.id}`,
            lat: currentStop.place.location.lat,
            lng: currentStop.place.location.lng,
            kind: 'stop' as const,
            stopNumber: currentStop.position,
            stopStatus: currentStop.status,
          },
        ]
      : []),
    ...filteredItems.map((alt) => ({
      id: `alt-${alt.place.id}`,
      lat: alt.place.location.lat,
      lng: alt.place.location.lng,
      kind: 'place' as const,
      name: alt.place.name,
      category: alt.place.categories[0]?.groupName ?? alt.place.categories[0]?.slug,
      label:
        alt.place.rating.travelbuddy.average !== null
          ? `★ ${alt.place.rating.travelbuddy.average.toFixed(1)}`
          : '★ New',
      priority: alt.score,
      active: selectedPlaceId === alt.place.id,
      onClick: () => setSelectedPlaceId(alt.place.id),
    })),
  ];

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[var(--bg)] text-[var(--tx)]">
      <div className="relative h-[280px] flex-none">
        <MapView center={activeOrigin} zoom={12.5} markers={resultMarkers} ignoreCategoryZoomGate />

        <div className="absolute top-3 left-2.5 right-3 z-10 flex items-center justify-between">
          <IconButton variant="fab" label="Close alternatives" onClick={onClose}>
            <Icon name="x" size="md" />
          </IconButton>

          <button
            type="button"
            onClick={() => setMode('picker')}
            className="inline-flex items-center gap-2 h-[34px] px-3 rounded-full bg-[var(--bg)] border border-[var(--line)] shadow-[0_2px_8px_rgba(0,0,0,0.08)] font-medium text-[12px] text-[var(--tx)]"
          >
            <span className={`tb-dot ${originSource === 'gps' ? '' : 'off'}`} aria-hidden="true" />
            <span>{originSource === 'gps' ? 'Around you' : 'Picked spot'}</span>
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto bg-[var(--bg)] border-t border-[var(--line)] -mt-4 rounded-t-[18px] relative z-[3] pb-8">
        <div className="px-4 pt-4">
          <h1 className="text-[18px] font-semibold tracking-[-0.015em] leading-[1.2] text-[var(--tx)]">
            {currentStop ? `Instead of ${currentStop.place.name}` : 'Nearby alternatives'}
          </h1>

          <div className="flex items-center justify-between text-[13px] text-[var(--mu)] my-2.5">
            <span id="hide-visited-label">Hide places you&apos;ve visited</span>
            <button
              type="button"
              role="switch"
              aria-checked={hideVisited}
              aria-labelledby="hide-visited-label"
              onClick={() => setHideVisited((v) => !v)}
              className={`w-[42px] h-[24px] rounded-full relative transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] ${
                hideVisited ? 'bg-[var(--pri)]' : 'bg-[var(--line)]'
              }`}
            >
              <span
                className={`absolute top-[2px] w-[20px] h-[20px] rounded-full bg-[var(--prt)] transition-all shadow-xs ${
                  hideVisited ? 'right-[2px]' : 'left-[2px]'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto no-scrollbar px-4 pb-2.5">
          <Chip
            active={filterTab === 'interests'}
            onClick={() =>
              setFilterTab((prev) => (prev === 'interests' ? 'all' : 'interests'))
            }
          >
            Matches my interests
          </Chip>
          <Chip
            active={filterTab === 'groups'}
            onClick={() => setFilterTab((prev) => (prev === 'groups' ? 'all' : 'groups'))}
          >
            Same groups
          </Chip>
          <Chip
            active={false}
            onClick={() => setMode('picker')}
          >
            Change spot
          </Chip>
        </div>

        <div className="px-4">
          {errorMsg ? (
            <Note variant="err" className="my-3">
              {errorMsg}
            </Note>
          ) : null}

          {loading ? (
            <div className="space-y-3 py-3" aria-label="Loading alternatives">
              {[1, 2, 3].map((n) => (
                <div key={n} className="flex gap-3 animate-pulse p-3 rounded-[var(--r)] border border-[var(--line)]">
                  <div className="w-16 h-16 rounded-[10px] bg-[var(--bg2)] flex-none" />
                  <div className="flex-1 space-y-2 py-1">
                    <div className="h-4 bg-[var(--bg2)] rounded w-2/3" />
                    <div className="h-3 bg-[var(--bg2)] rounded w-1/2" />
                    <div className="h-7 bg-[var(--bg2)] rounded w-full" />
                  </div>
                </div>
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="py-5 space-y-3">
              <Note variant="info">
                No alternative places found for this filter and radius. Try switching to another
                filter or picking a wider radius on the map.
              </Note>
              <div className="flex gap-2">
                {filterTab !== 'all' ? (
                  <Button variant="alt" size="sm" onClick={() => setFilterTab('all')}>
                    Show all nearby
                  </Button>
                ) : null}
                <Button variant="primary" size="sm" onClick={() => setMode('picker')}>
                  Adjust spot & radius
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              {filteredItems.map((alt) => {
                const categoryLabel = alt.place.categories[0]?.name ?? 'Place';
                const subtitle = alt.place.locality
                  ? `${categoryLabel} · ${alt.place.locality}`
                  : categoryLabel;
                const estDurationS = estimateDurationFromMeters(alt.straightLineM * 1.4);
                const isSelected = selectedPlaceId === alt.place.id;
                const merged = mergePlaceRatings(alt.place.rating);

                return (
                  <div
                    key={alt.place.id}
                    className={`flex gap-3 p-3 items-start rounded-[var(--r)] border transition-colors ${
                      isSelected
                        ? 'border-[var(--pri)] bg-[var(--pri-s)]'
                        : 'border-[var(--line)] bg-[var(--surf)]'
                    }`}
                  >
                    <div className="w-16 h-16 rounded-[10px] overflow-hidden flex-none bg-[var(--sub)] border border-[var(--line)]">
                      <PlaceImage
                        src={alt.place.thumbnailUrl}
                        alt={alt.place.name}
                        scene={deriveSceneName(alt.place)}
                      />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-[15px] leading-[1.25] text-[var(--tx)]">
                        {alt.place.name}
                      </div>
                      <div className="text-[12.5px] text-[var(--mu)]">{subtitle}</div>

                      <div className="flex items-center gap-1.5 my-1 flex-wrap">
                        <RatingBadge
                          average={merged.average}
                          count={merged.count}
                        />
                        <span className="text-[12px] text-[var(--mu)] tn">
                          · ~{formatDistance(alt.straightLineM)} · ~{formatDuration(estDurationS)}{' '}
                          <em className="italic">est.</em>
                        </span>
                      </div>

                      <ReasonBadge label={alt.reason.label} kind={alt.reason.kind} />

                      <div className="flex gap-2 mt-2.5">
                        {currentStop ? (
                          <Button
                            variant="alt"
                            size="sm"
                            fullWidth={false}
                            className="flex-1"
                            loading={applyingKey === `${alt.place.id}:replace`}
                            disabled={applyingKey !== null}
                            onClick={() => void handleApply(alt, 'replace')}
                          >
                            Replace stop {currentStop.position}
                          </Button>
                        ) : null}
                        <Button
                          variant="primary"
                          size="sm"
                          fullWidth={false}
                          className="flex-1"
                          loading={applyingKey === `${alt.place.id}:add`}
                          disabled={applyingKey !== null}
                          onClick={() => void handleApply(alt, 'add')}
                        >
                          Add to trip
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
