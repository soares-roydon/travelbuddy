import React from 'react';
import type { StopReason } from '@travelbuddy/contracts';

export interface ReasonBadgeProps {
  label: string;
  kind?: StopReason['kind'];
  className?: string;
}

/**
 * Stop selection reason pill matching docs/designs/new/travelbuddy.html (.tag / .tag.ok).
 */
export function ReasonBadge({ label, kind = 'interest', className = '' }: ReasonBadgeProps) {
  const isInterest = kind === 'interest';
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] px-2 py-[2px] rounded-full border leading-[1.3] whitespace-nowrap ${
        isInterest
          ? 'text-[var(--ok)] border-[#16a34a44]'
          : 'text-[var(--mu)] border-[var(--line)]'
      } ${className}`.trim()}
    >
      {label}
    </span>
  );
}
