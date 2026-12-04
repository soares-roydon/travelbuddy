'use client';

import type { LiveTrip, Place, PlaceSummary, Taxonomy } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GOA_DEFAULT_CENTER, MapView, type MapMarkerItem } from '@/components/map/MapView';
import { Icon, resolveGroupIconName } from '@/components/svg/Icon';
import { BottomSheet, type SheetSnap, type SheetSnapHeights } from '@/components/ui/BottomSheet';
import { Button, IconButton } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { Note } from '@/components/ui/Note';
import { PlaceImage } from '@/components/ui/PlaceImage';
import { mergePlaceRatings } from '@/components/ui/RatingBadge';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { useToast } from '@/components/ui/Toast';
import { api, type PlaceMarker } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AddToTripSheet } from './AddToTripSheet';
import { PlaceCard } from './PlaceCard';
import { formatApiError, formatDistanceM, formatOpeningStatus, GOA_DEFAULT_BBOX, pickPlaceScene } from './utils';

type ExploreMode = 'map' | 'list';

const VIEW_OPTIONS = [
  { value: 'map', label: 'Map' },
  { value: 'list', label: 'List' },
] as const;

const NEAR_RADIUS_M = 15_000;

function placeToSummary(place: Place): PlaceSummary {
  return {
    id: place.id,
    name: place.name,
    location: place.location,
    locality: place.locality,
    categories: place.categories,
    rating: place.rating,
    thumbnailUrl: place.thumbnailUrl,
    openingHours: place.openingHours,
    straightLineM: place.straightLineM,
  };
}

/**
 * Explore screen (/explore) matching docs/designs/new/travelbuddy.html (#explore):
 * - Full-bleed MapLibre map with colored category pins (FR-052, FR-053, FR-058, FR-059)
 * - Floating compact search bar & category group chips with icons (GET /v1/taxonomy, GET /v1/places)
 * - Transient GPS locate FAB & optional live-trip "Up next" pill (BR-019/NFR-031)
 * - Docked bottom sheet with peek photo carousel + full list view & Map/List toggle
 */
export function ExploreView() {
  const router = useRouter();
  const { status: authStatus } = useAuth();
  const { showToast } = useToast();

  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [viewMode, setViewMode] = useState<ExploreMode>('map');
  const [activeTrip, setActiveTrip] = useState<LiveTrip | null>(null);

  // Coordinates remain strictly in transient React state (BR-019, NFR-031, NFR-032)
  const [nearCoords, setNearCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [mapViewport, setMapViewport] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    revision: number;
  }>({
    lat: GOA_DEFAULT_CENTER.lat,
    lng: GOA_DEFAULT_CENTER.lng,
    zoom: GOA_DEFAULT_CENTER.zoom,
    revision: 0,
  });
  const [bbox, setBbox] = useState<string>(GOA_DEFAULT_BBOX);
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  const [markers, setMarkers] = useState<PlaceMarker[]>([]);
  const [markersError, setMarkersError] = useState<string | null>(null);

  const [places, setPlaces] = useState<PlaceSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingPlaces, setLoadingPlaces] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [placesError, setPlacesError] = useState<string | null>(null);

  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [selectedPlaceSpotlight, setSelectedPlaceSpotlight] = useState<PlaceSummary | null>(null);
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('peek');
  const [stageHeight, setStageHeight] = useState(0);
  const [fabOpacity, setFabOpacity] = useState(1);

  const [bookmarkTarget, setBookmarkTarget] = useState<PlaceSummary | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const placesAbortRef = useRef<AbortController | null>(null);
  const markersAbortRef = useRef<AbortController | null>(null);

  // Measure available vertical overlay stage for Google-Maps-style peek/half/full snap points
  useEffect(() => {
    if (viewMode !== 'map') return;
    const el = stageRef.current;
    if (!el) return;

    const update = () => {
      if (el.clientHeight > 0) {
        setStageHeight(el.clientHeight);
      }
    };
    update();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [viewMode]);

  const handleSheetHeightChange = useCallback(
    ({ height, heights }: { height: number; heights: SheetSnapHeights }) => {
      const span = Math.max(1, heights.full - heights.half);
      const progressAboveHalf = Math.max(0, (height - heights.half) / span);
      const nextOpacity = Math.max(0, Math.min(1, 1 - (progressAboveHalf - 0.55) / 0.3));
      setFabOpacity(nextOpacity);
    },
    [],
  );

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // Load taxonomy groups for filter chips
  useEffect(() => {
    const controller = new AbortController();
    api.places
      .getTaxonomy(controller.signal)
      .then((res) => setTaxonomy(res))
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      });
    return () => controller.abort();
  }, []);

  // Silently check if user has an active live trip for the "Up next" floating pill
  useEffect(() => {
    if (authStatus !== 'authenticated') {
      setActiveTrip(null);
      return;
    }
    const controller = new AbortController();
    api.liveTrips
      .getActive(controller.signal)
      .then((trip) => setActiveTrip(trip))
      .catch(() => setActiveTrip(null));
    return () => controller.abort();
  }, [authStatus]);

  // Load map markers for current bbox + optional group filter
  const fetchMarkers = useCallback(async () => {
    markersAbortRef.current?.abort();
    const controller = new AbortController();
    markersAbortRef.current = controller;
    setMarkersError(null);

    try {
      const res = await api.places.listMarkers(
        {
          bbox,
          groupId: selectedGroupId ? [selectedGroupId] : undefined,
          limit: 300,
        },
        controller.signal,
      );
      setMarkers(res.items);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setMarkersError(formatApiError(err, 'Could not refresh map pins.'));
    }
  }, [bbox, selectedGroupId]);

  useEffect(() => {
    void fetchMarkers();
    return () => markersAbortRef.current?.abort();
  }, [fetchMarkers]);

  // Load paginated places list
  const fetchPlaces = useCallback(
    async (cursor?: string) => {
      if (cursor) {
        setLoadingMore(true);
      } else {
        placesAbortRef.current?.abort();
        setLoadingPlaces(true);
      }
      const controller = new AbortController();
      if (!cursor) {
        placesAbortRef.current = controller;
      }
      setPlacesError(null);

      try {
        const res = await api.places.list(
          {
            q: debouncedQuery || undefined,
            near: nearCoords ? `${nearCoords.lat},${nearCoords.lng}` : undefined,
            radiusM: nearCoords ? NEAR_RADIUS_M : undefined,
            bbox: !nearCoords && !debouncedQuery ? bbox : undefined,
            groupId: selectedGroupId ? [selectedGroupId] : undefined,
            limit: 20,
            cursor,
          },
          controller.signal,
        );
        setPlaces((prev) => (cursor ? [...prev, ...res.items] : res.items));
        setNextCursor(res.nextCursor);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPlacesError(formatApiError(err, 'Could not load places.'));
      } finally {
        setLoadingPlaces(false);
        setLoadingMore(false);
      }
    },
    [bbox, debouncedQuery, nearCoords, selectedGroupId],
  );

  useEffect(() => {
    void fetchPlaces();
    return () => placesAbortRef.current?.abort();
  }, [fetchPlaces]);

  // Load full place summary when user taps a map marker not already in `places`
  const handleSelectMarker = useCallback(
    async (markerId: string) => {
      setSelectedPlaceId(markerId);
      setSheetSnap((prev) => (prev === 'peek' ? 'half' : prev));
      const existing = places.find((p) => p.id === markerId);
      if (existing) {
        setSelectedPlaceSpotlight(null);
        return;
      }
      try {
        const detail = await api.places.getById(markerId);
        setSelectedPlaceSpotlight(placeToSummary(detail));
      } catch (err) {
        showToast({
          tone: 'err',
          message: formatApiError(err, 'Could not load place details.'),
        });
      }
    },
    [places, showToast],
  );

  const handleLocateMe = () => {
    setLocationNotice(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationNotice('Location services are not supported in this browser.');
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setNearCoords(next);
        setMapViewport((prev) => ({
          lat: next.lat,
          lng: next.lng,
          zoom: 13,
          revision: prev.revision + 1,
        }));
        setLocating(false);
      },
      (err) => {
        setLocating(false);
        const message =
          err.code === 1
            ? 'Location permission denied. Pan the map or search by name instead.'
            : 'Unable to determine your location right now.';
        setLocationNotice(message);
        showToast({ tone: 'warn', message });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30_000 },
    );
  };

  const handleClearFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setSelectedGroupId(null);
    setNearCoords(null);
    setSelectedPlaceId(null);
    setSelectedPlaceSpotlight(null);
    setLocationNotice(null);
  };

  const ratingById = useMemo(() => {
    const map = new Map<string, { average: number | null; count: number; category?: string }>();
    for (const p of places) {
      map.set(p.id, {
        ...mergePlaceRatings(p.rating),
        category: p.categories[0]?.groupName ?? p.categories[0]?.slug,
      });
    }
    if (selectedPlaceSpotlight) {
      map.set(selectedPlaceSpotlight.id, {
        ...mergePlaceRatings(selectedPlaceSpotlight.rating),
        category:
          selectedPlaceSpotlight.categories[0]?.groupName ??
          selectedPlaceSpotlight.categories[0]?.slug,
      });
    }
    return map;
  }, [places, selectedPlaceSpotlight]);

  const groupSlugById = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of taxonomy?.groups ?? []) {
      map.set(group.id, group.slug || group.name);
    }
    return map;
  }, [taxonomy]);

  const mapMarkers: MapMarkerItem[] = useMemo(
    () => [
      ...(nearCoords
        ? [
            {
              id: 'user-location',
              lat: nearCoords.lat,
              lng: nearCoords.lng,
              kind: 'user' as const,
            },
          ]
        : []),
      ...markers.map((marker) => {
        const rating = ratingById.get(marker.id);
        const average = rating?.average ?? null;
        const count = rating?.count ?? 0;
        const category =
          (marker.groupId ? groupSlugById.get(marker.groupId) : undefined) ?? rating?.category;
        const label = average !== null ? `★ ${average.toFixed(1)}` : marker.name;
        const priority = average !== null ? average * 100 + Math.min(count, 500) : 0;
        return {
          id: marker.id,
          lat: marker.location.lat,
          lng: marker.location.lng,
          kind: 'place' as const,
          name: marker.name,
          category,
          label,
          priority,
          active: selectedPlaceId === marker.id,
          onClick: () => void handleSelectMarker(marker.id),
        };
      }),
    ],
    [markers, nearCoords, ratingById, groupSlugById, selectedPlaceId, handleSelectMarker],
  );

  const orderedPlaces = useMemo(() => {
    if (
      selectedPlaceSpotlight &&
      selectedPlaceSpotlight.id === selectedPlaceId &&
      !places.some((p) => p.id === selectedPlaceId)
    ) {
      return [selectedPlaceSpotlight, ...places];
    }
    return places;
  }, [places, selectedPlaceId, selectedPlaceSpotlight]);

  const sheetTitle = nearCoords
    ? 'Near you'
    : debouncedQuery
      ? `Results for “${debouncedQuery}”`
      : 'Top places in this area';

  const activeFilterCount =
    (selectedGroupId ? 1 : 0) + (debouncedQuery ? 1 : 0) + (nearCoords ? 1 : 0);

  const activeCurrentStop = useMemo(() => {
    if (!activeTrip || activeTrip.status !== 'active') return null;
    if (activeTrip.currentStopId) {
      return activeTrip.stops.find((s) => s.id === activeTrip.currentStopId) ?? null;
    }
    return activeTrip.stops.find((s) => s.status === 'current') ?? null;
  }, [activeTrip]);

  const sheetHeader = (
    <div className="space-y-2.5">
      <div className="flex items-center gap-3">
        <div className="flex-1 min-w-0">
          <h2 className="text-[15px] leading-[1.2] font-bold tracking-[-0.01em] text-[var(--tx)] truncate">
            <span>{sheetTitle}</span>
            {!loadingPlaces && orderedPlaces.length > 0 ? (
              <span className="text-[var(--mu)] font-normal tn"> · {orderedPlaces.length}</span>
            ) : null}
          </h2>
          {loadingPlaces ? (
            <p className="text-[12px] text-[var(--mu)] mt-0.5">Loading places…</p>
          ) : null}
        </div>
        <SegmentedControl
          options={VIEW_OPTIONS}
          value={viewMode}
          onChange={setViewMode}
          ariaLabel="Explore view mode"
          className="w-[120px] flex-none"
        />
      </div>

      {/* Peek carousel matching docs/designs/travelbuddy-redesign.html (Explore bottom sheet) */}
      {viewMode === 'map' && sheetSnap === 'peek' && orderedPlaces.length > 0 ? (
        <div className="flex gap-3 overflow-x-auto no-scrollbar -mx-4 px-4 pb-2">
          {orderedPlaces.slice(0, 10).map((place) => {
            const merged = mergePlaceRatings(place.rating);
            const catName = place.categories[0]?.name ?? 'Place';
            const compactDistance = formatDistanceM(place.straightLineM)?.replace(' away', '');
            const openStatus = formatOpeningStatus(place.openingHours);
            const isSel = selectedPlaceId === place.id;
            return (
              <button
                key={place.id}
                type="button"
                onClick={() => {
                  if (isSel) {
                    router.push(`/places/${encodeURIComponent(place.id)}`);
                  } else {
                    setSelectedPlaceId(place.id);
                    setMapViewport((prev) => ({
                      lat: place.location.lat,
                      lng: place.location.lng,
                      zoom: Math.max(prev.zoom, 14),
                      revision: prev.revision + 1,
                    }));
                  }
                }}
                className="flex-none w-[236px] text-left group rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)]"
              >
                <div
                  className={`w-full h-[100px] rounded-[14px] overflow-hidden bg-[var(--sub)] border border-[var(--line)] ${
                    isSel ? 'ring-2 ring-[var(--pri)] ring-offset-1' : ''
                  }`}
                >
                  <PlaceImage
                    src={place.thumbnailUrl}
                    alt={place.name}
                    scene={pickPlaceScene(place)}
                  />
                </div>
                <div className="mt-2">
                  <div className="text-[15px] font-bold tracking-[-0.01em] leading-[1.25] text-[var(--tx)] truncate group-hover:underline">
                    {place.name}
                  </div>
                  <div className="mt-[2px] flex items-center gap-1.5 text-[12px] leading-[1.3] truncate">
                    <span className="inline-flex items-center gap-[3px] font-bold text-[var(--tx)] tn flex-none">
                      <Icon name="star" size="xs" filled className="text-[var(--amb)] !w-[13px] !h-[13px]" />
                      {merged.average !== null ? merged.average.toFixed(1) : 'New'}
                    </span>
                    <span className="text-[var(--mu)] truncate tn">
                      ({merged.count.toLocaleString()}) · {catName}
                    </span>
                  </div>
                  {compactDistance || openStatus.label ? (
                    <div className="text-[12px] leading-[1.3] text-[var(--mu)] truncate tn mt-[1px]">
                      {compactDistance ? <span>{compactDistance}</span> : null}
                      {compactDistance && openStatus.label ? <span> · </span> : null}
                      {openStatus.label ? (
                        <span className={openStatus.isOpen ? 'text-[var(--ok)] font-semibold' : ''}>
                          {openStatus.label}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );

  const listContent = (
    <div className="pb-4 space-y-2.5">
      {locationNotice ? <Note variant="warn">{locationNotice}</Note> : null}

      {markersError && viewMode === 'map' ? (
        <Note variant="warn">
          <div className="flex items-center justify-between gap-2">
            <span>{markersError}</span>
            <button
              type="button"
              onClick={() => void fetchMarkers()}
              className="font-medium underline shrink-0"
            >
              Retry
            </button>
          </div>
        </Note>
      ) : null}

      {placesError ? (
        <Note variant="err">
          <div className="flex items-center justify-between gap-2">
            <span>{placesError}</span>
            <button
              type="button"
              onClick={() => void fetchPlaces()}
              className="font-medium underline shrink-0"
            >
              Retry
            </button>
          </div>
        </Note>
      ) : null}

      {loadingPlaces ? (
        <div className="space-y-3 py-1" aria-label="Loading places">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="flex items-center gap-3 py-2">
              <div className="flex-1 space-y-2">
                <div className="h-4 w-2/3 rounded bg-[var(--bg2)] animate-pulse" />
                <div className="h-3 w-1/2 rounded bg-[var(--bg2)] animate-pulse" />
                <div className="h-3 w-1/3 rounded bg-[var(--bg2)] animate-pulse" />
              </div>
              <div className="w-[88px] h-[88px] rounded-[12px] bg-[var(--bg2)] animate-pulse flex-none" />
            </div>
          ))}
        </div>
      ) : orderedPlaces.length === 0 ? (
        <div className="py-6 text-center space-y-3">
          <p className="text-[13px] text-[var(--mu)]">
            No Goa places matched this area or filter.
          </p>
          {activeFilterCount > 0 ? (
            <Button variant="alt" size="sm" fullWidth={false} onClick={handleClearFilters}>
              Clear filters
            </Button>
          ) : null}
        </div>
      ) : (
        <>
          {!(viewMode === 'map' && sheetSnap === 'peek') ? (
            <div>
              {orderedPlaces.map((place) => (
                <PlaceCard
                  key={place.id}
                  place={place}
                  selected={selectedPlaceId === place.id}
                  onBookmark={setBookmarkTarget}
                />
              ))}
            </div>
          ) : null}

          {nextCursor ? (
            <div className="pt-2">
              <Button
                variant="alt"
                size="sm"
                loading={loadingMore}
                onClick={() => void fetchPlaces(nextCursor)}
              >
                {loadingMore ? 'Loading more…' : 'Load more places'}
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  );

  return (
    <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--sea)]">
      {/* Map backdrop always mounted in map mode */}
      {viewMode === 'map' ? (
        <div className="absolute inset-0 z-0">
          <MapView
            center={{ lat: mapViewport.lat, lng: mapViewport.lng }}
            zoom={mapViewport.zoom}
            recenterTrigger={mapViewport.revision}
            markers={mapMarkers}
            ignoreCategoryZoomGate={Boolean(selectedGroupId || debouncedQuery)}
            onBoundsChange={(nextBbox) => setBbox(nextBbox)}
          />
        </div>
      ) : null}

      {/* Floating Search & Category Chips matching docs/designs/travelbuddy-redesign.html (.top) */}
      <header
        className={`relative z-10 pt-3.5 space-y-2.5 flex-none ${
          viewMode === 'list' ? 'bg-[var(--surf)] pb-2.5 border-b border-[var(--line)]' : ''
        }`}
      >
        <div className="px-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setDebouncedQuery(searchInput.trim());
            }}
            className="h-[44px] rounded-[12px] border border-[var(--line)] bg-[var(--surf)] shadow-[0_4px_14px_#0f1c2e14] flex items-center gap-2.5 px-3.5 text-[var(--mu)]"
          >
            <Icon name="search" size="sm" className="text-[var(--mu)] flex-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              aria-label="Search places"
              placeholder="Search forts, cafés, beaches"
              className="flex-1 min-w-0 bg-transparent text-[14px] text-[var(--tx)] placeholder:text-[var(--mu)] focus:outline-none"
            />
            {searchInput.length > 0 ? (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                }}
                className="w-6 h-6 rounded-full grid place-items-center text-[var(--mu)] hover:bg-[var(--sub)]"
              >
                <Icon name="x" size="xs" />
              </button>
            ) : null}
          </form>
        </div>

        <div
          role="group"
          aria-label="Place categories"
          className={`flex gap-1.5 overflow-x-auto no-scrollbar px-4 pb-1 transition-opacity ${
            viewMode === 'map' && sheetSnap === 'full' ? 'opacity-0 pointer-events-none' : ''
          }`}
        >
          <Chip
            floating
            active={selectedGroupId === null}
            onClick={() => setSelectedGroupId(null)}
          >
            All
          </Chip>
          {(taxonomy?.groups ?? []).map((group) => (
            <Chip
              key={group.id}
              floating
              active={selectedGroupId === group.id}
              onClick={() =>
                setSelectedGroupId((prev) => (prev === group.id ? null : group.id))
              }
            >
              <Icon
                name={resolveGroupIconName(group.slug || group.name)}
                className="!w-[14px] !h-[14px]"
              />
              {group.name}
            </Chip>
          ))}
        </div>
      </header>

      {viewMode === 'map' ? (
        <div
          ref={stageRef}
          className="relative z-[6] flex-1 min-h-0 w-full flex flex-col justify-end pointer-events-none"
        >
          <div
            style={{ opacity: fabOpacity }}
            className={`flex items-center justify-between gap-2 px-4 pb-3 transition-opacity duration-200 ${
              fabOpacity > 0.15 ? 'pointer-events-auto' : 'pointer-events-none'
            }`}
          >
            {activeTrip && activeCurrentStop ? (
              <Link
                href={`/trips/${activeTrip.id}/live`}
                className="h-[38px] px-3.5 rounded-full border border-[var(--line)] bg-[var(--surf)] shadow-[0_2px_10px_#0f1c2e14] inline-flex items-center gap-2 text-[13px] font-medium text-[var(--tx)] max-w-[calc(100%-56px)]"
              >
                <span className="tb-dot" aria-hidden="true" />
                <span className="truncate">Up next · {activeCurrentStop.place.name}</span>
                <Icon name="next" size="xs" className="text-[var(--mu)]" />
              </Link>
            ) : (
              <span />
            )}

            <IconButton
              variant="fab"
              label={locating ? 'Locating…' : 'Use my location'}
              onClick={handleLocateMe}
              disabled={locating}
            >
              <Icon
                name={locating ? 'spin' : 'locate'}
                size="sm"
                className={locating ? 'tb-spin' : ''}
              />
            </IconButton>
          </div>
          <BottomSheet
            mode="docked"
            draggable
            snap={sheetSnap}
            onSnapChange={setSheetSnap}
            containerHeight={stageHeight}
            onDragHeightChange={handleSheetHeightChange}
            scrollResetKey={selectedPlaceId}
            ariaLabel="Places nearby"
            header={sheetHeader}
            className="pointer-events-auto"
          >
            {listContent}
          </BottomSheet>
        </div>
      ) : (
        <div className="relative z-[6] flex-1 min-h-0 bg-[var(--bg)] flex flex-col">
          <div className="px-4 py-3 border-b border-[var(--line)] flex-none">{sheetHeader}</div>
          <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-1">{listContent}</div>
        </div>
      )}

      <AddToTripSheet
        open={Boolean(bookmarkTarget)}
        onClose={() => setBookmarkTarget(null)}
        placeId={bookmarkTarget?.id ?? ''}
        placeName={bookmarkTarget?.name ?? ''}
        returnPath="/explore"
      />
    </div>
  );
}
