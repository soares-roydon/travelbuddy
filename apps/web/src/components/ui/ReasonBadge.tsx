import React from 'react';
import type { StopReason } from '@travelbuddy/contracts';

export interface ReasonBadgeProps {
  label: string;
  kind?: StopReason['kind'];
  className?: string;
}

/**
 * Stop selection reason chip explaining why a stop was picked (FR-103, AC-024).
 */
export function ReasonBadge({ label, kind = 'interest', className = '' }: ReasonBadgeProps) {
  const isGroupOnly = kind === 'group_only';
  return (
    <span
      className={`inline-flex items-center gap-[6px] text-[12px] font-semibold px-[9px] py-[4px] rounded-[8px] leading-[1.2] ${
        isGroupOnly
          ? 'bg-transparent text-[var(--ink2)] shadow-[inset_0_0_0_1px_var(--line)]'
          : 'bg-[var(--azul-t)] text-[var(--azul-d)]'
      } ${className}`.trim()}
    >
      <span
        className={`w-[8px] h-[8px] rounded-[2.5px] flex-none ${
          isGroupOnly ? 'shadow-[inset_0_0_0_1.5px_var(--ink3)]' : 'bg-[var(--azul)]'
        }`}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}
