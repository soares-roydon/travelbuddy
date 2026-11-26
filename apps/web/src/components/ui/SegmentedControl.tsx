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
 * Segmented toggle matching .seg (Map/List, Planned/Completed).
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
      className={`flex p-[3px] rounded-[12px] bg-[var(--azul-t)] ${className}`.trim()}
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
            className={`flex-1 text-center py-[8px] px-[14px] rounded-[9px] text-[13px] font-semibold whitespace-nowrap transition-all ${
              active
                ? 'bg-white text-[var(--azul)] shadow-[0_1px_3px_rgba(16,32,80,0.18)]'
                : 'text-[var(--ink2)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
