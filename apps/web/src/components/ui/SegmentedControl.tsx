import React from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  className?: string;
}

/**
 * Segmented toggle matching docs/designs/new/travelbuddy.html (.seg).
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`flex p-[3px] rounded-[10px] bg-[var(--bg2)] border border-[var(--line)] ${className}`.trim()}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(option.value)}
            className={`flex-1 h-[32px] text-center px-3 rounded-[7px] text-[13px] whitespace-nowrap transition-all ${
              active
                ? 'bg-[var(--bg)] text-[var(--tx)] font-medium shadow-[0_0_0_1px_var(--line)]'
                : 'text-[var(--mu)] hover:text-[var(--tx)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
