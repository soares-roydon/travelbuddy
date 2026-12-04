'use client';

import type { PlaceSummary } from '@travelbuddy/contracts';
import React, { useEffect, useRef, useState } from 'react';
import { MapView } from '@/components/map/MapView';
import { Icon } from '@/components/svg/Icon';
import { BottomSheet, Button, IconButton, Note } from '@/components/ui';
import { api } from '@/lib/api';
import { formatApiErrorMessage, GOA_PRESET_STARTS } from './draftStore';

export interface StartPointValue {
  lat: number;
  lng: number;
  label?: string;
  sourceKind: 'preset' | 'gps' | 'map' | 'place';
}

export interface StartPointPickerSheetProps {
  open: boolean;
  value: StartPointValue;
  onClose: () => void;
  onConfirm: (next: StartPointValue) => void;
}

/**
 * Interactive start point picker modal using MapLibre, Goa presets, place search,
 * and optional browser geolocation (coordinates kept purely in React state per NFR-032).
 */
export function StartPointPickerSheet({
  open,
  value,
  onClose,
  onConfirm,
}: StartPointPickerSheetProps) {
  const [draft, setDraft] = useState<StartPointValue>(value);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PlaceSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'locating' | 'error'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [mapRecenterTick, setMapRecenterTick] = useState(0);
  const suppressNextSearchRef = useRef(false);

  useEffect(() => {
    if (open) {
      setDraft(value);
      setSearchError(null);
      setGpsError(null);
      setGpsStatus('idle');
      setMapRecenterTick((n) => n + 1);
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    if (suppressNextSearchRef.current) {
      suppressNextSearchRef.current = false;
      return;
    }
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      if (trimmed.length === 0) {
        setSearchResults([]);
        setSearchError(null);
      }
      return;
    }
    const timer = setTimeout(() => {
      void (async () => {
        setSearching(true);
        setSearchError(null);
        try {
          const page = await api.places.list({ q: trimmed, limit: 6 });
          setSearchResults(page.items);
          if (page.items.length === 0) {
            setSearchError('No places matched that search in Goa.');
          }
        } catch (err) {
          setSearchError(formatApiErrorMessage(err, 'Could not search places right now.'));
        } finally {
          setSearching(false);
        }
      })();
    }, 250);
    return () => clearTimeout(timer);
  }, [open, searchQuery]);

  const handleUseGps = () => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatus('error');
      setGpsError('Location is not supported in this browser. Pick a spot on the map instead.');
      return;
    }
    setGpsStatus('locating');
    setGpsError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsStatus('idle');
        setDraft({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: 'Current location',
          sourceKind: 'gps',
        });
        setMapRecenterTick((n) => n + 1);
      },
      (err) => {
        setGpsStatus('error');
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError('Location permission was denied. Tap the map or choose a Goa area below.');
        } else {
          setGpsError('Could not read your GPS position. Tap the map or choose a Goa area below.');
        }
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  };

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      const page = await api.places.list({ q: trimmed, limit: 6 });
      setSearchResults(page.items);
      if (page.items.length === 0) {
        setSearchError('No places matched that search in Goa.');
      }
    } catch (err) {
      setSearchError(formatApiErrorMessage(err, 'Could not search places right now.'));
    } finally {
      setSearching(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      mode="modal"
      ariaLabel="Choose start location"
      header={
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[18px] font-semibold tracking-[-0.015em] leading-tight text-[var(--tx)]">
            Where do you start?
          </h2>
          <IconButton label="Close start picker" onClick={onClose}>
            <Icon name="x" size="sm" />
          </IconButton>
        </div>
      }
    >
      <div className="space-y-4 pb-2">
        <div className="relative h-[220px] rounded-[var(--r)] overflow-hidden border border-[var(--line)]">
          <MapView
            center={{ lat: draft.lat, lng: draft.lng }}
            zoom={13}
            recenterTrigger={mapRecenterTick}
            showControls
            hideAttribution
            markers={[
              {
                id: 'draft-start',
                lat: draft.lat,
                lng: draft.lng,
                kind: 'start',
              },
            ]}
            onMapClick={(coords) => {
              setDraft({
                lat: coords.lat,
                lng: coords.lng,
                label: 'Pinned on map',
                sourceKind: 'map',
              });
            }}
          />
          <div className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-[var(--surf)]/95 border border-[var(--line)] px-2.5 py-1 text-[11px] font-medium text-[var(--mu)] shadow-sm">
            Tap anywhere on map to move pin
          </div>
        </div>

        <div className="flex items-center justify-between gap-2">
          <Button
            variant="alt"
            size="sm"
            fullWidth={false}
            loading={gpsStatus === 'locating'}
            onClick={handleUseGps}
          >
            <Icon name="locate" size="xs" />
            {gpsStatus === 'locating' ? 'Locating…' : 'Use current location'}
          </Button>
          <span className="text-[12px] text-[var(--mu)] tn">
            {draft.lat.toFixed(4)}, {draft.lng.toFixed(4)}
          </span>
        </div>

        {gpsError ? <Note variant="warn">{gpsError}</Note> : null}

        <div>
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search a Goa town or landmark…"
              aria-label="Search Goa start place"
              className="flex-1 min-w-0 h-[42px] rounded-[10px] border border-[var(--line)] bg-[var(--surf)] px-3 text-[14px] text-[var(--tx)] placeholder:text-[var(--mu)] focus:outline-none focus:border-[var(--pri)]"
            />
            <Button type="submit" variant="alt" size="md" fullWidth={false} loading={searching}>
              Search
            </Button>
          </form>
          {searchError ? (
            <p className="mt-1.5 text-[12.5px] text-[var(--mu)]">{searchError}</p>
          ) : null}
          {searchResults.length > 0 ? (
            <ul className="mt-2 divide-y divide-[var(--line)] rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)]">
              {searchResults.map((place) => (
                <li key={place.id}>
                  <button
                    type="button"
                    onClick={() => {
                      suppressNextSearchRef.current = true;
                      setSearchQuery(place.name);
                      setSearchError(null);
                      setDraft({
                        lat: place.location.lat,
                        lng: place.location.lng,
                        label: place.name,
                        sourceKind: 'place',
                      });
                      setSearchResults([]);
                      setMapRecenterTick((n) => n + 1);
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-[var(--sub)]"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-medium truncate text-[var(--tx)]">
                        {place.name}
                      </div>
                      {place.locality ? (
                        <div className="text-[12px] text-[var(--mu)] truncate">
                          {place.locality}
                        </div>
                      ) : null}
                    </div>
                    <span className="font-semibold text-[13px] text-[var(--pri)] px-2 py-1">
                      Pick
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div>
          <div className="text-[12px] font-semibold text-[var(--mu)] mb-2">
            Popular starting points
          </div>
          <div className="flex flex-wrap gap-2">
            {GOA_PRESET_STARTS.map((preset) => {
              const selected =
                Math.abs(draft.lat - preset.lat) < 0.0005 &&
                Math.abs(draft.lng - preset.lng) < 0.0005;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setDraft({
                      lat: preset.lat,
                      lng: preset.lng,
                      label: preset.label,
                      sourceKind: 'preset',
                    });
                    setMapRecenterTick((n) => n + 1);
                  }}
                  className={`h-[32px] px-3 rounded-full text-[12px] font-medium border transition-colors ${
                    selected
                      ? 'bg-[var(--tx)] text-[var(--bg)] border-[var(--tx)] font-semibold'
                      : 'bg-[var(--surf)] text-[var(--tx)] border-[var(--line)] hover:bg-[var(--sub)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <Button
          onClick={() => {
            const cleanLabel = draft.label?.trim();
            onConfirm({
              ...draft,
              label: cleanLabel && cleanLabel.length > 0 ? cleanLabel : undefined,
            });
          }}
        >
          Confirm start point
        </Button>
      </div>
    </BottomSheet>
  );
}
