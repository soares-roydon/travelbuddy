import React from 'react';
import { Icon } from '@/components/svg/Icon';

export interface StarRatingProps {
  value: number;
  max?: number;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

/**
 * Visual 1-5 star bar matching docs/designs/new/travelbuddy.html (stars).
 */
export function StarRating({ value, max = 5, size = 'xs', className = '' }: StarRatingProps) {
  const filledCount = Math.round(value);
  return (
    <span
      className={`inline-flex items-center gap-[1px] text-[#f59e0b] ${className}`.trim()}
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
            className={isFilled ? 'text-[#f59e0b]' : 'text-[var(--line)]'}
          />
        );
      })}
    </span>
  );
}

export interface RatingBadgeProps {
  average: number | null;
  count: number;
  externalAverage?: number | null;
  className?: string;
}

/**
 * Compact rating badge keeping TravelBuddy rating primary and external rating distinct (FR-094, BR-016).
 */
export function RatingBadge({
  average,
  count,
  externalAverage,
  className = '',
}: RatingBadgeProps) {
  return (
    <div className={`inline-flex items-center gap-1.5 text-[12px] ${className}`.trim()}>
      <span className="inline-flex items-center gap-1 font-medium text-[12px] text-[var(--tx)] tn">
        <span className="text-[#f59e0b]" aria-hidden="true">
          ★
        </span>
        {average !== null ? average.toFixed(1) : 'New'}
      </span>
      <span className="text-[var(--mu)] tn">
        ({count})
      </span>
      {externalAverage !== undefined && externalAverage !== null ? (
        <span className="text-[var(--mu)] tn">· External {externalAverage.toFixed(1)}</span>
      ) : null}
    </div>
  );
}

export interface RatingComparisonProps {
  travelbuddy: { average: number | null; count: number };
  external: { average: number; count: number; source: string; asOf: string } | null;
}

/**
 * Side-by-side TravelBuddy vs External rating cards (.two) matching travelbuddy.html (AC-018, FR-094).
 */
export function RatingComparison({ travelbuddy, external }: RatingComparisonProps) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] p-3">
        <div className="text-[12px] text-[var(--mu)]">TravelBuddy rating</div>
        <div className="text-[20px] leading-[1.2] font-semibold tracking-[-0.02em] my-1 text-[var(--tx)] tn">
          {travelbuddy.average !== null ? travelbuddy.average.toFixed(1) : '—'}
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <StarRating value={travelbuddy.average ?? 0} />
          <span className="text-[12px] text-[var(--mu)] tn">
            {travelbuddy.count} {travelbuddy.count === 1 ? 'review' : 'reviews'}
          </span>
        </div>
      </div>
      <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] p-3">
        <div className="text-[12px] text-[var(--mu)]">External rating</div>
        {external ? (
          <>
            <div className="text-[20px] leading-[1.2] font-semibold tracking-[-0.02em] my-1 text-[var(--tx)] tn">
              {external.average.toFixed(1)}
            </div>
            <div className="text-[12px] text-[var(--mu)] tn">
              {external.count.toLocaleString()} ratings
            </div>
            <div className="text-[11px] text-[var(--mu)] mt-0.5">Supplied with place data</div>
          </>
        ) : (
          <div className="text-[12px] text-[var(--mu)] mt-2">Not available</div>
        )}
      </div>
    </div>
  );
}
