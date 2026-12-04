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
 * Segmented toggle matching docs/designs/travelbuddy-redesign.html (.seg).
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
      className={`flex p-[3px] rounded-[10px] bg-[var(--sub)] ${className}`.trim()}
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
            className={`flex-1 h-[34px] text-center px-3 rounded-[8px] text-[13px] whitespace-nowrap transition-all ${
              active
                ? 'bg-[var(--surf)] text-[var(--tx)] font-semibold shadow-[0_1px_3px_#0f1c2e22]'
                : 'text-[var(--mu)] font-medium hover:text-[var(--tx)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
