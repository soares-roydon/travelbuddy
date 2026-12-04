import React from 'react';
import type { PlaceSummary } from '@travelbuddy/contracts';
import { Icon } from '@/components/svg/Icon';

export interface MergedRatingSummary {
  average: number | null;
  count: number;
}

/**
 * Combines TravelBuddy user ratings and external ratings into one weighted summary
 * without inventing synthetic data. Backend contracts remain unchanged.
 */
export function mergePlaceRatings(rating: PlaceSummary['rating']): MergedRatingSummary {
  const tbAvg = rating.travelbuddy.average;
  const tbCount = rating.travelbuddy.count;
  const ext = rating.external;

  const hasTb = tbAvg !== null && tbCount > 0;
  const hasExt = ext !== null && ext.count > 0;

  if (hasTb && hasExt) {
    const total = tbCount + ext.count;
    const weighted = (tbAvg * tbCount + ext.average * ext.count) / total;
    return { average: Number(weighted.toFixed(1)), count: total };
  }
  if (hasTb) {
    return { average: Number(tbAvg.toFixed(1)), count: tbCount };
  }
  if (ext) {
    return { average: Number(ext.average.toFixed(1)), count: ext.count };
  }
  return { average: null, count: 0 };
}

export interface StarRatingProps {
  value: number;
  max?: number;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

/**
 * Visual 1-5 star bar matching docs/designs/travelbuddy-redesign.html.
 */
export function StarRating({ value, max = 5, size = 'xs', className = '' }: StarRatingProps) {
  const filledCount = Math.round(value);
  return (
    <span
      className={`inline-flex items-center gap-[2px] text-[var(--amb)] ${className}`.trim()}
      aria-label={`${value.toFixed(1)} out of ${max} stars`}
    >
      {Array.from({ length: max }, (_, idx) => {
        const isFilled = idx < filledCount;
        return (
          <Icon
            key={idx}
            name="star"
            size={size}
            filled
            className={isFilled ? 'text-[var(--amb)]' : 'text-[var(--line)]'}
          />
        );
      })}
    </span>
  );
}

export interface RatingBadgeProps {
  average: number | null;
  count: number;
  className?: string;
}

/**
 * Compact merged star rating pill for cards and list rows.
 */
export function RatingBadge({ average, count, className = '' }: RatingBadgeProps) {
  return (
    <div className={`inline-flex items-center gap-1 text-[12px] ${className}`.trim()}>
      <span className="inline-flex items-center gap-1 font-semibold text-[12px] text-[var(--tx)] tn">
        <span className="text-[var(--amb)]" aria-hidden="true">
          ★
        </span>
        {average !== null ? average.toFixed(1) : 'New'}
      </span>
      <span className="text-[var(--mu)] tn">({count.toLocaleString()})</span>
    </div>
  );
}

export interface RatingComparisonProps {
  travelbuddy: { average: number | null; count: number };
  external: { average: number; count: number; source: string; asOf: string } | null;
}

/**
 * Unified single rating card displaying the merged TravelBuddy + external rating
 * for Place Details matching docs/designs/travelbuddy-redesign.html.
 */
export function RatingComparison({ travelbuddy, external }: RatingComparisonProps) {
  const merged = mergePlaceRatings({ travelbuddy, external });

  return (
    <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)] p-4 flex items-center justify-between gap-4">
      <div>
        <div className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)]">
          Traveler rating
        </div>
        <div className="flex items-baseline gap-2 mt-1">
          <span className="text-[28px] leading-[1.1] font-bold tracking-[-0.03em] text-[var(--tx)] tn">
            {merged.average !== null ? merged.average.toFixed(1) : '—'}
          </span>
          <span className="text-[12px] text-[var(--mu)] tn">/ 5.0</span>
        </div>
      </div>

      <div className="flex flex-col items-end gap-1">
        <StarRating value={merged.average ?? 0} size="sm" />
        <div className="text-[12px] text-[var(--mu)] tn">
          {merged.count > 0
            ? `${merged.count.toLocaleString()} ${merged.count === 1 ? 'review' : 'reviews'}`
            : 'No reviews yet'}
        </div>
      </div>
    </div>
  );
}
