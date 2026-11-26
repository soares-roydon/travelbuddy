'use client';

import type { PlaceSummary } from '@travelbuddy/contracts';
import Link from 'next/link';
import React from 'react';
import { Icon, SceneIllustration } from '@/components/svg/Icon';
import { IconButton } from '@/components/ui/Button';
import { RatingBadge } from '@/components/ui/RatingBadge';
import { formatDistanceM, formatPlaceSubtitle, pickPlaceScene } from './utils';

export interface PlaceCardProps {
  place: PlaceSummary;
  selected?: boolean;
  onBookmark?: (place: PlaceSummary) => void;
}

/**
 * Compact place list card matching docs/designs/discover.html (.place).
 */
export function PlaceCard({ place, selected = false, onBookmark }: PlaceCardProps) {
  const distanceLabel = formatDistanceM(place.straightLineM);
  const subtitle = formatPlaceSubtitle(place);

  return (
    <div
      data-testid={`place-card-${place.id}`}
      className={`flex items-center gap-3 py-3 border-b border-[var(--line)] last:border-b-0 transition-colors ${
        selected ? 'bg-[var(--azul-t)]/35 -mx-2 px-2 rounded-2xl' : ''
      }`}
    >
      <Link
        href={`/places/${encodeURIComponent(place.id)}`}
        className="flex items-center gap-3 flex-1 min-w-0 group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)] rounded-xl"
      >
        <div className="w-16 h-16 rounded-[14px] overflow-hidden flex-none bg-[var(--azul-t)]">
          {place.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={place.thumbnailUrl}
              alt={place.name}
              className="w-full h-full object-cover"
            />
          ) : (
            <SceneIllustration name={pickPlaceScene(place)} />
          )}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-[family-name:var(--f-d)] font-bold text-[16px] leading-[1.2] tracking-[-0.015em] text-[var(--ink)] truncate group-hover:text-[var(--azul)]">
            {place.name}
          </div>
          <div className="text-[13px] text-[var(--ink2)] truncate mt-0.5">
            {subtitle}
            {distanceLabel ? ` · ${distanceLabel}` : ''}
          </div>
          <RatingBadge
            average={place.rating.travelbuddy.average}
            count={place.rating.travelbuddy.count}
            externalAverage={place.rating.external?.average ?? null}
            className="mt-1"
          />
        </div>
      </Link>

      {onBookmark ? (
        <IconButton
          label={`Add ${place.name} to trip`}
          onClick={() => onBookmark(place)}
          className="text-[var(--ink3)] hover:text-[var(--azul)]"
        >
          <Icon name="bookmark" size="md" />
        </IconButton>
      ) : null}
    </div>
  );
}
