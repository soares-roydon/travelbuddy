'use client';

import type { PlaceSummary } from '@travelbuddy/contracts';
import React, { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (open) {
      setDraft(value);
      setSearchError(null);
      setGpsError(null);
      setGpsStatus('idle');
    }
  }, [open, value]);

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
          <h2 className="text-[20px] font-bold leading-tight">Where do you start?</h2>
          <IconButton label="Close start picker" onClick={onClose}>
            <Icon name="x" size="sm" />
          </IconButton>
        </div>
      }
    >
      <div className="space-y-4 pb-2">
        <div className="relative h-[190px] rounded-[16px] overflow-hidden shadow-[0_0_0_1px_var(--line)]">
          <MapView
            center={{ lat: draft.lat, lng: draft.lng }}
            zoom={12}
            showControls
            markers={[
              {
                id: 'draft-start',
                lat: draft.lat,
                lng: draft.lng,
                kind: 'start',
              },
            ]}
            onMapClick={(coords) => {
              setDraft((prev) => ({
                lat: coords.lat,
                lng: coords.lng,
                label: prev.sourceKind === 'map' ? prev.label : 'Pinned on map',
                sourceKind: 'map',
              }));
            }}
          />
          <div className="pointer-events-none absolute top-2.5 left-2.5 rounded-full bg-white/95 px-2.5 py-1 text-[11.5px] font-semibold text-[var(--ink2)] shadow-sm">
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
          <span className="text-[12px] text-[var(--ink3)] tn">
            {draft.lat.toFixed(4)}, {draft.lng.toFixed(4)}
          </span>
        </div>

        {gpsError ? <Note variant="warn">{gpsError}</Note> : null}

        <label className="block">
          <span className="block text-[13px] font-semibold text-[var(--ink2)] mb-1.5">
            Start label (optional)
          </span>
          <input
            type="text"
            maxLength={120}
            value={draft.label ?? ''}
            onChange={(e) =>
              setDraft((prev) => ({
                ...prev,
                label: e.target.value,
              }))
            }
            placeholder="e.g., Hotel in Panaji"
            className="w-full h-[46px] rounded-[14px] border-[1.5px] border-[var(--line)] bg-white px-3.5 text-[15px] font-medium focus:outline-none focus:border-[var(--azul)] focus:shadow-[0_0_0_3px_var(--azul-t)]"
          />
        </label>

        <div>
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search a Goa town or landmark…"
              aria-label="Search Goa start place"
              className="flex-1 min-w-0 h-[44px] rounded-[12px] border-[1.5px] border-[var(--line)] bg-white px-3 text-[14px] focus:outline-none focus:border-[var(--azul)]"
            />
            <Button type="submit" variant="alt" size="sm" fullWidth={false} loading={searching}>
              Search
            </Button>
          </form>
          {searchError ? (
            <p className="mt-1.5 text-[12.5px] text-[var(--ink2)]">{searchError}</p>
          ) : null}
          {searchResults.length > 0 ? (
            <ul className="mt-2 divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)] bg-white">
              {searchResults.map((place) => (
                <li key={place.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setDraft({
                        lat: place.location.lat,
                        lng: place.location.lng,
                        label: place.name,
                        sourceKind: 'place',
                      });
                      setSearchResults([]);
                    }}
                    className="w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-[var(--salt)]"
                  >
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold truncate">{place.name}</div>
                      {place.locality ? (
                        <div className="text-[12px] text-[var(--ink2)] truncate">
                          {place.locality}
                        </div>
                      ) : null}
                    </div>
                    <span className="font-bold text-[14px] text-[var(--azul)] px-2 py-1">
                      Pick
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <div>
          <div className="text-[12.5px] font-semibold text-[var(--ink2)] mb-2">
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
                  onClick={() =>
                    setDraft({
                      lat: preset.lat,
                      lng: preset.lng,
                      label: preset.label,
                      sourceKind: 'preset',
                    })
                  }
                  className={`h-[34px] px-3 rounded-full text-[13px] font-semibold transition-colors ${
                    selected
                      ? 'bg-[var(--azul)] text-white'
                      : 'bg-white text-[var(--ink2)] shadow-[inset_0_0_0_1.5px_var(--line)]'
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
