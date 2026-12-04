import React from 'react';
import type { StopReason } from '@travelbuddy/contracts';

export interface ReasonBadgeProps {
  label: string;
  kind?: StopReason['kind'];
  className?: string;
}

/**
 * Stop selection reason pill matching docs/designs/travelbuddy-redesign.html (.tag / .tag.ok).
 */
export function ReasonBadge({ label, kind = 'interest', className = '' }: ReasonBadgeProps) {
  const isInterest = kind === 'interest';
  return (
    <span
      className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-[3px] rounded-full border leading-[1.3] whitespace-nowrap ${
        isInterest
          ? 'bg-[var(--ok-t)] text-[var(--ok)] border-transparent'
          : 'bg-[var(--sub)] text-[var(--mu)] border-[var(--line)]'
      } ${className}`.trim()}
    >
      {label}
    </span>
  );
}
