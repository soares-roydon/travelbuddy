import React from 'react';

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  floating?: boolean;
}

/**
 * Filter / selection pill chip matching docs/designs/new/travelbuddy.html (.chip).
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
      className={`h-[30px] px-3 rounded-full inline-flex items-center gap-[6px] text-[13px] whitespace-nowrap flex-none border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] ${
        active
          ? 'bg-[var(--pri)] text-[var(--prt)] border-[var(--pri)] font-medium'
          : 'bg-[var(--bg)] text-[var(--mu)] border-[var(--line)] hover:text-[var(--tx)]'
      } ${floating ? 'shadow-[0_2px_8px_#0000000d]' : ''} ${className}`.trim()}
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
 * Accessible checkbox chip matching docs/designs/new/travelbuddy.html (.chip / .chip.on).
 */
export function SelectChip({ label, sub = false, className = '', ...inputProps }: SelectChipProps) {
  return (
    <label className={`relative inline-block cursor-pointer ${className}`.trim()}>
      <input type="checkbox" className="peer sr-only" {...inputProps} />
      <span
        className={`inline-flex items-center gap-[6px] rounded-full px-3 text-[13px] border border-[var(--line)] bg-[var(--bg)] text-[var(--mu)] transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-[var(--tx)] peer-focus-visible:outline-offset-2 peer-checked:bg-[var(--pri)] peer-checked:text-[var(--prt)] peer-checked:border-[var(--pri)] peer-checked:font-medium ${
          sub ? 'h-[30px]' : 'h-[34px] text-[14px]'
        }`}
      >
        {label}
      </span>
    </label>
  );
}
