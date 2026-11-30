'use client';

import type { Itinerary } from '@travelbuddy/contracts';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Button, IconButton, Note } from '@/components/ui';
import { api, isApiError } from '@/lib/api';
import { formatApiErrorMessage } from './draftStore';
import { ItineraryEditor } from './ItineraryEditor';

export interface SavedItineraryEditorProps {
  itineraryId: string;
}

/**
 * Loads an owned saved itinerary and mounts ItineraryEditor (/itineraries/[id]/edit).
 */
export function SavedItineraryEditor({ itineraryId }: SavedItineraryEditorProps) {
  const router = useRouter();
  const [itinerary, setItinerary] = useState<Itinerary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; notFound?: boolean } | null>(null);

  const loadItinerary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.itineraries.getById(itineraryId);
      setItinerary(data);
    } catch (err) {
      if (isApiError(err) && err.status === 404) {
        setError({ message: 'Itinerary not found.', notFound: true });
      } else {
        setError({ message: formatApiErrorMessage(err, 'Could not load itinerary.') });
      }
    } finally {
      setLoading(false);
    }
  }, [itineraryId]);

  useEffect(() => {
    void loadItinerary();
  }, [loadItinerary]);

  if (loading) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] p-5 space-y-3" aria-label="Loading editor">
        <div className="h-10 w-1/2 rounded bg-[var(--bg2)] animate-pulse" />
        <div className="h-14 rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
        <div className="h-16 rounded bg-[var(--bg2)] animate-pulse" />
        <div className="h-16 rounded bg-[var(--bg2)] animate-pulse" />
      </div>
    );
  }

  if (error || !itinerary) {
    return (
      <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
        <header className="flex items-center gap-1 px-3 min-h-[52px] border-b border-[var(--line)]">
          <IconButton label="Back to trips" onClick={() => router.push('/trips')}>
            <Icon name="back" />
          </IconButton>
          <h1 className="text-[18px] font-semibold">Edit itinerary</h1>
        </header>
        <div className="p-5 space-y-4">
          <Note variant="err">{error?.message ?? 'Itinerary unavailable.'}</Note>
          <div className="flex gap-2.5">
            {!error?.notFound ? (
              <Button variant="alt" fullWidth={false} onClick={() => void loadItinerary()}>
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

  return (
    <ItineraryEditor
      mode="saved"
      itinerary={itinerary}
      onUpdate={(next) => setItinerary(next as Itinerary)}
      onDone={() => router.push(`/itineraries/${itinerary.id}`)}
    />
  );
}
