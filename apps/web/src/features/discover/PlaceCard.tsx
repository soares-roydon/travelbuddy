'use client';

import type { PlaceSummary } from '@travelbuddy/contracts';
import Link from 'next/link';
import React from 'react';
import { Icon, resolveGroupIconName } from '@/components/svg/Icon';
import { PlaceImage } from '@/components/ui/PlaceImage';
import { mergePlaceRatings, RatingBadge } from '@/components/ui/RatingBadge';
import { formatDistanceM, formatOpeningStatus, formatPlaceSubtitle, pickPlaceScene } from './utils';

export interface PlaceCardProps {
  place: PlaceSummary;
  selected?: boolean;
  onBookmark?: (place: PlaceSummary) => void;
}

/**
 * Compact place list row matching docs/designs/travelbuddy-redesign.html (.row).
 */
export function PlaceCard({ place, selected = false, onBookmark }: PlaceCardProps) {
  const distanceLabel = formatDistanceM(place.straightLineM);
  const subtitle = formatPlaceSubtitle(place);
  const primaryCategory = place.categories[0];
  const groupLabel = primaryCategory?.groupName ?? primaryCategory?.name;
  const merged = mergePlaceRatings(place.rating);
  const openStatus = formatOpeningStatus(place.openingHours);

  return (
    <div
      data-testid={`place-card-${place.id}`}
      className={`flex gap-3 py-3.5 border-b border-[var(--line)] last:border-b-0 transition-colors ${
        selected ? 'bg-[var(--pri-s)] -mx-2 px-2 rounded-[var(--r)]' : ''
      }`}
    >
      <Link
        href={`/places/${encodeURIComponent(place.id)}`}
        className="flex-1 min-w-0 group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)] rounded-lg"
      >
        <div className="font-semibold text-[15px] leading-[1.3] text-[var(--tx)] truncate group-hover:underline">
          {place.name}
        </div>
        <RatingBadge
          average={merged.average}
          count={merged.count}
          className="mt-0.5"
        />
        <div className="text-[12px] text-[var(--mu)] truncate mt-0.5">
          {subtitle}
          {distanceLabel ? ` · ${distanceLabel}` : ''}
        </div>
        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
          {openStatus.label ? (
            <span
              className={`inline-flex items-center text-[11px] font-semibold px-2 py-[2px] rounded-full whitespace-nowrap ${
                openStatus.isOpen
                  ? 'bg-[var(--ok-t)] text-[var(--ok)]'
                  : 'bg-[var(--sub)] text-[var(--mu)]'
              }`}
            >
              {openStatus.label}
            </span>
          ) : null}
          {groupLabel ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-[2px] rounded-full bg-[var(--sub)] border border-[var(--line)] text-[var(--mu)] whitespace-nowrap">
              <Icon
                name={resolveGroupIconName(primaryCategory?.groupName ?? primaryCategory?.slug)}
                className="!w-[12px] !h-[12px]"
              />
              {groupLabel}
            </span>
          ) : null}
        </div>
      </Link>

      <div className="relative flex-none w-[106px] h-[90px] rounded-[12px] overflow-hidden bg-[var(--sub)] border border-[var(--line)]">
        <Link
          href={`/places/${encodeURIComponent(place.id)}`}
          aria-label={`View ${place.name}`}
          className="block w-full h-full"
        >
          <PlaceImage
            src={place.thumbnailUrl}
            alt={place.name}
            scene={pickPlaceScene(place)}
          />
        </Link>
        {onBookmark ? (
          <button
            type="button"
            aria-label={`Add ${place.name} to trip`}
            onClick={(e) => {
              e.stopPropagation();
              onBookmark(place);
            }}
            className="absolute right-1.5 bottom-1.5 w-[28px] h-[28px] rounded-[8px] bg-[var(--pri)] text-[var(--prt)] grid place-items-center shadow-sm hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)]"
          >
            <Icon name="plus" size="xs" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
