'use client';

import type { Place, PlaceSummary, Taxonomy } from '@travelbuddy/contracts';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GOA_DEFAULT_CENTER, MapView, type MapMarkerItem } from '@/components/map/MapView';
import { Icon } from '@/components/svg/Icon';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { Button, IconButton } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { Note } from '@/components/ui/Note';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { useToast } from '@/components/ui/Toast';
import { api, type PlaceMarker } from '@/lib/api';
import { AddToTripSheet } from './AddToTripSheet';
import { PlaceCard } from './PlaceCard';
import { formatApiError, GOA_DEFAULT_BBOX } from './utils';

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
    straightLineM: place.straightLineM,
  };
}

/**
 * Explore screen (/explore) matching docs/designs/discover.html:
 * - MapLibre map with rating/place pins & pan/zoom bbox queries (FR-052, FR-053, FR-058, FR-059)
 * - Floating search bar & category group chips (GET /v1/taxonomy, GET /v1/places)
 * - Transient GPS locate button (never stored in Web Storage or URLs per BR-019/NFR-031)
 * - Docked bottom sheet + Map/List segmented toggle + cursor pagination
 */
export function ExploreView() {
  const { showToast } = useToast();

  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [viewMode, setViewMode] = useState<ExploreMode>('map');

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

  const [bookmarkTarget, setBookmarkTarget] = useState<PlaceSummary | null>(null);

  const placesAbortRef = useRef<AbortController | null>(null);
  const markersAbortRef = useRef<AbortController | null>(null);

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
    const map = new Map<string, number | null>();
    for (const p of places) {
      map.set(p.id, p.rating.travelbuddy.average);
    }
    if (selectedPlaceSpotlight) {
      map.set(selectedPlaceSpotlight.id, selectedPlaceSpotlight.rating.travelbuddy.average);
    }
    return map;
  }, [places, selectedPlaceSpotlight]);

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
        const label =
          rating !== undefined && rating !== null ? `★ ${rating.toFixed(1)}` : marker.name;
        return {
          id: marker.id,
          lat: marker.location.lat,
          lng: marker.location.lng,
          kind: 'place' as const,
          label,
          active: selectedPlaceId === marker.id,
          onClick: () => void handleSelectMarker(marker.id),
        };
      }),
    ],
    [markers, nearCoords, ratingById, selectedPlaceId, handleSelectMarker],
  );

  const orderedPlaces = useMemo(() => {
    if (!selectedPlaceId) return places;
    const match = places.find((p) => p.id === selectedPlaceId);
    if (match) {
      return [match, ...places.filter((p) => p.id !== selectedPlaceId)];
    }
    if (selectedPlaceSpotlight && selectedPlaceSpotlight.id === selectedPlaceId) {
      return [selectedPlaceSpotlight, ...places];
    }
    return places;
  }, [places, selectedPlaceId, selectedPlaceSpotlight]);

  const sheetTitle = nearCoords
    ? 'Near you'
    : debouncedQuery
      ? `Results for “${debouncedQuery}”`
      : 'Near Goa';

  const activeFilterCount =
    (selectedGroupId ? 1 : 0) + (debouncedQuery ? 1 : 0) + (nearCoords ? 1 : 0);

  const sheetHeader = (
    <div className="flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <h2 className="font-[family-name:var(--f-d)] text-[20px] leading-[1.15] font-bold tracking-[-0.02em] truncate">
          {sheetTitle}
        </h2>
        <p className="text-[12px] text-[var(--ink2)] tn mt-0.5">
          {loadingPlaces
            ? 'Loading places…'
            : `${orderedPlaces.length} ${orderedPlaces.length === 1 ? 'place' : 'places'}${
                viewMode === 'map' ? ' on the map' : ''
              }`}
        </p>
      </div>
      <SegmentedControl
        options={VIEW_OPTIONS}
        value={viewMode}
        onChange={setViewMode}
        ariaLabel="Explore view mode"
      />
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
              className="font-bold underline shrink-0"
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
              className="font-bold underline shrink-0"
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
              <div className="w-16 h-16 rounded-[14px] bg-[var(--salt)] animate-pulse flex-none" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-2/3 rounded bg-[var(--salt)] animate-pulse" />
                <div className="h-3 w-1/2 rounded bg-[var(--salt)] animate-pulse" />
                <div className="h-3 w-1/3 rounded bg-[var(--salt)] animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : orderedPlaces.length === 0 ? (
        <div className="py-6 text-center space-y-3">
          <p className="text-[14px] text-[var(--ink2)]">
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
    <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[#CDE4F1]">
      {/* Map backdrop always mounted in map mode */}
      {viewMode === 'map' ? (
        <div className="absolute inset-0 z-0">
          <MapView
            key={mapViewport.revision}
            center={{ lat: mapViewport.lat, lng: mapViewport.lng }}
            zoom={mapViewport.zoom}
            markers={mapMarkers}
            onBoundsChange={(nextBbox) => setBbox(nextBbox)}
          />
        </div>
      ) : null}

      {/* Floating Search & Category Chips */}
      <header
        className={`relative z-10 pt-3 px-3 space-y-2.5 flex-none ${
          viewMode === 'list' ? 'bg-[var(--salt)] pb-2 border-b border-[var(--line)]' : ''
        }`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setDebouncedQuery(searchInput.trim());
          }}
          className="h-[48px] rounded-[24px] bg-white shadow-[0_2px_12px_rgba(16,32,80,0.2)] flex items-center gap-2.5 px-4"
        >
          <Icon name="search" size="md" className="text-[var(--ink3)] flex-none" />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            aria-label="Search places"
            placeholder="Search forts, cafés, beaches"
            className="flex-1 min-w-0 bg-transparent text-[15px] font-medium text-[var(--ink)] placeholder:text-[var(--ink3)] focus:outline-none"
          />
          {searchInput.length > 0 ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearchInput('');
                setDebouncedQuery('');
              }}
              className="w-7 h-7 rounded-full grid place-items-center text-[var(--ink3)] hover:bg-[var(--salt)]"
            >
              <Icon name="x" size="xs" />
            </button>
          ) : null}
        </form>

        <div
          role="group"
          aria-label="Place categories"
          className="flex gap-2 overflow-x-auto no-scrollbar pb-1"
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
              {group.name}
            </Chip>
          ))}
        </div>
      </header>

      {viewMode === 'map' ? (
        <div className="relative z-[6] flex-1 min-h-0 flex flex-col justify-end pointer-events-none">
          <div className="flex justify-end px-3 pb-3 pointer-events-auto">
            <IconButton
              variant="fab"
              label={locating ? 'Locating…' : 'Use my location'}
              onClick={handleLocateMe}
              disabled={locating}
            >
              <Icon name={locating ? 'spin' : 'locate'} size="md" className={locating ? 'tb-spin' : ''} />
            </IconButton>
          </div>
          <BottomSheet
            mode="docked"
            header={sheetHeader}
            className="h-[340px] max-h-[52dvh] pointer-events-auto"
          >
            {listContent}
          </BottomSheet>
        </div>
      ) : (
        <div className="relative z-[6] flex-1 min-h-0 bg-white flex flex-col">
          <div className="px-5 py-3 border-b border-[var(--line)] flex-none">{sheetHeader}</div>
          <div className="flex-1 min-h-0 overflow-y-auto px-5 pt-2">{listContent}</div>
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
