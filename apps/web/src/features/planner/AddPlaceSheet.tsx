'use client';

import type { Coordinates, PlaceSummary } from '@travelbuddy/contracts';
import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { BottomSheet, Button, IconButton, Note, TextButton } from '@/components/ui';
import { api } from '@/lib/api';
import { formatApiErrorMessage, formatPlaceSubtitle } from './draftStore';

export interface AddPlaceSheetProps {
  open: boolean;
  dayNo: number;
  start: Coordinates;
  radiusM: number;
  existingPlaceIds: Set<string>;
  onClose: () => void;
  onSelectPlace: (place: PlaceSummary) => void;
}

/**
 * Searchable Goa place picker modal for adding a stop to an itinerary day (FR-045).
 */
export function AddPlaceSheet({
  open,
  dayNo,
  start,
  radiusM,
  existingPlaceIds,
  onClose,
  onSelectPlace,
}: AddPlaceSheetProps) {
  const [query, setQuery] = useState('');
  const [places, setPlaces] = useState<PlaceSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPlaces = useCallback(
    async (opts: { search: string; cursor?: string; append?: boolean }) => {
      if (opts.append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const page = await api.places.list({
          q: opts.search.trim() || undefined,
          near: `${start.lat},${start.lng}`,
          radiusM,
          limit: 12,
          cursor: opts.cursor,
        });
        setPlaces((prev) => (opts.append ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (err) {
        setError(formatApiErrorMessage(err, 'Could not load places.'));
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [start.lat, start.lng, radiusM],
  );

  useEffect(() => {
    if (!open) return;
    setQuery('');
    void fetchPlaces({ search: '' });
  }, [open, fetchPlaces]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void fetchPlaces({ search: query });
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      mode="modal"
      ariaLabel={`Add a place to Day ${dayNo}`}
      header={
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[17px] font-semibold leading-tight text-[var(--tx)]">
            Add a place to Day {dayNo}
          </h2>
          <IconButton label="Close add place" onClick={onClose}>
            <Icon name="x" size="sm" />
          </IconButton>
        </div>
      }
    >
      <div className="space-y-3 pb-3">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search forts, beaches, cafes…"
            aria-label="Search places to add"
            className="flex-1 min-w-0 h-[38px] rounded-[8px] border border-[var(--line)] bg-[var(--bg)] px-3 text-[14px] text-[var(--tx)] focus:outline-none focus:border-[var(--tx)]"
          />
          <Button type="submit" variant="alt" size="sm" fullWidth={false} loading={loading}>
            Search
          </Button>
        </form>

        {error ? <Note variant="err">{error}</Note> : null}

        {loading ? (
          <div className="space-y-2 py-2" aria-label="Loading places">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-14 rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
            ))}
          </div>
        ) : places.length === 0 ? (
          <div className="py-6 text-center text-[13px] text-[var(--mu)]">
            No places found matching your search.
          </div>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {places.map((place) => {
              const alreadyAdded = existingPlaceIds.has(place.id);
              return (
                <li key={place.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-[var(--tx)] truncate">
                      {place.name}
                    </div>
                    <div className="text-[12px] text-[var(--mu)] truncate">
                      {formatPlaceSubtitle(place)}
                    </div>
                  </div>
                  {alreadyAdded ? (
                    <span className="text-[12px] text-[var(--mu)] px-2">
                      In trip
                    </span>
                  ) : (
                    <TextButton onClick={() => onSelectPlace(place)}>Add</TextButton>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {nextCursor ? (
          <Button
            variant="alt"
            size="sm"
            loading={loadingMore}
            onClick={() => void fetchPlaces({ search: query, cursor: nextCursor, append: true })}
          >
            Load more places
          </Button>
        ) : null}
      </div>
    </BottomSheet>
  );
}
