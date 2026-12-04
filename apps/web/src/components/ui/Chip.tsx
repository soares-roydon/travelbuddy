import React from 'react';

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  floating?: boolean;
}

/**
 * Filter / selection pill chip matching docs/designs/travelbuddy-redesign.html (.chip / .chip.on).
 */
export function Chip({
  active = false,
  floating = false,
  type = 'button',
  className = '',
  children,
  ...rest
}: ChipProps) {
  return (
    <button
      type={type}
      aria-pressed={active}
      className={`h-[36px] px-[14px] rounded-full inline-flex items-center gap-[6px] text-[13px] whitespace-nowrap flex-none border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)] ${
        active
          ? 'bg-[var(--tx)] text-[var(--bg)] border-[var(--tx)] font-semibold'
          : 'bg-[var(--surf)] text-[var(--tx)] border-[var(--line)] font-medium hover:border-[var(--mu)]'
      } ${floating ? 'shadow-[0_2px_8px_#0f1c2e14]' : ''} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface SelectChipProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label: string;
  sub?: boolean;
}

/**
 * Accessible checkbox chip matching docs/designs/travelbuddy-redesign.html (.chip / .chip.on).
 */
export function SelectChip({ label, sub = false, className = '', ...inputProps }: SelectChipProps) {
  return (
    <label className={`relative inline-block cursor-pointer ${className}`.trim()}>
      <input type="checkbox" className="peer sr-only" {...inputProps} />
      <span
        className={`inline-flex items-center gap-[6px] rounded-full px-[14px] text-[13px] font-medium border border-[var(--line)] bg-[var(--surf)] text-[var(--tx)] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--pri)] peer-focus-visible:outline-offset-2 peer-checked:bg-[var(--tx)] peer-checked:text-[var(--bg)] peer-checked:border-[var(--tx)] peer-checked:font-semibold ${
          sub ? 'h-[32px]' : 'h-[36px] text-[14px]'
        }`}
      >
        {label}
      </span>
    </label>
  );
}
