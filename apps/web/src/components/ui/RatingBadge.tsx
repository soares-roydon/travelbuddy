import React from 'react';
import { Icon } from '@/components/svg/Icon';

export interface StarRatingProps {
  value: number;
  max?: number;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

/**
 * Visual 1-5 star bar matching .stars.
 */
export function StarRating({ value, max = 5, size = 'xs', className = '' }: StarRatingProps) {
  const filledCount = Math.round(value);
  return (
    <span
      className={`inline-flex items-center gap-[1px] text-[var(--star)] ${className}`.trim()}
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
            className={isFilled ? 'text-[var(--star)]' : 'text-[var(--line)]'}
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
    <div className={`inline-flex items-center gap-2 text-[12px] ${className}`.trim()}>
      <span className="inline-flex items-center gap-[4px] font-bold text-[13.5px] text-[var(--ink)] tn">
        <Icon name="star" size="xs" filled className="text-[var(--star)]" />
        {average !== null ? average.toFixed(1) : 'New'}
      </span>
      <span className="text-[var(--ink2)] tn">
        {count} {count === 1 ? 'review' : 'reviews'}
      </span>
      {externalAverage !== undefined && externalAverage !== null ? (
        <span className="text-[var(--ink3)] tn">· External {externalAverage.toFixed(1)}</span>
      ) : null}
    </div>
  );
}

export interface RatingComparisonProps {
  travelbuddy: { average: number | null; count: number };
  external: { average: number; count: number; source: string; asOf: string } | null;
}

/**
 * Side-by-side TravelBuddy vs External rating cards on Place Details (AC-018, FR-094).
 */
export function RatingComparison({ travelbuddy, external }: RatingComparisonProps) {
  return (
    <div className="grid grid-cols-[1.15fr_1fr] gap-[10px]">
      <div className="rounded-[16px] px-[14px] py-3 bg-[var(--azul-t)]">
        <div className="text-[12.5px] font-semibold text-[var(--ink)]">TravelBuddy rating</div>
        <div className="font-[family-name:var(--f-d)] text-[34px] leading-[1.05] font-bold tracking-[-0.03em] my-1 tn">
          {travelbuddy.average !== null ? travelbuddy.average.toFixed(1) : '—'}
        </div>
        <StarRating value={travelbuddy.average ?? 0} />
        <div className="text-[12px] text-[var(--ink2)] mt-0.5 tn">
          {travelbuddy.count} {travelbuddy.count === 1 ? 'review' : 'reviews'}
        </div>
      </div>
      <div className="rounded-[16px] px-[14px] py-3 text-[var(--ink2)] shadow-[inset_0_0_0_1.5px_var(--line)]">
        <div className="text-[12.5px] font-semibold">External rating</div>
        {external ? (
          <>
            <div className="font-[family-name:var(--f-d)] text-[26px] leading-[1.05] font-bold tracking-[-0.03em] my-1 text-[var(--ink2)] tn">
              {external.average.toFixed(1)}
            </div>
            <div className="text-[12px] tn">{external.count.toLocaleString()} ratings</div>
            <div className="text-[12px] text-[var(--ink3)] mt-0.5">Supplied with place data</div>
          </>
        ) : (
          <div className="text-[12px] text-[var(--ink3)] mt-2">Not available</div>
        )}
      </div>
    </div>
  );
}
