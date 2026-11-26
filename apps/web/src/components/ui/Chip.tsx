import React from 'react';

export interface ChipProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  floating?: boolean;
}

/**
 * Filter / selection pill chip (.chip).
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
      className={`h-[36px] px-[14px] rounded-[18px] inline-flex items-center gap-[6px] text-[13.5px] font-semibold whitespace-nowrap flex-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)] ${
        active
          ? 'bg-[var(--azul)] text-white shadow-none'
          : 'bg-[var(--paper)] text-[var(--ink2)] shadow-[inset_0_0_0_1.5px_var(--line)]'
      } ${
        floating
          ? active
            ? 'shadow-[0_2px_8px_rgba(16,32,80,0.3)]'
            : 'shadow-[0_2px_8px_rgba(16,32,80,0.18)]'
          : ''
      } ${className}`.trim()}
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
 * Accessible checkbox chip for group/interest picking (.sel / .sel.sub).
 */
export function SelectChip({ label, sub = false, className = '', ...inputProps }: SelectChipProps) {
  return (
    <label className={`relative inline-block cursor-pointer ${className}`.trim()}>
      <input type="checkbox" className="peer sr-only" {...inputProps} />
      <span
        className={`inline-flex items-center gap-[6px] rounded-[20px] px-[15px] text-[14px] transition-colors peer-focus-visible:outline-3 peer-focus-visible:outline-[var(--mango)] peer-focus-visible:outline-offset-2 ${
          sub
            ? 'h-[38px] font-medium bg-white text-[var(--ink2)] shadow-[inset_0_0_0_1.5px_var(--line)] peer-checked:bg-[var(--azul-t)] peer-checked:text-[var(--azul-d)] peer-checked:shadow-[inset_0_0_0_2px_var(--azul)]'
            : 'h-[40px] font-semibold bg-white text-[var(--ink2)] shadow-[inset_0_0_0_1.5px_var(--line)] peer-checked:bg-[var(--azul)] peer-checked:text-white peer-checked:shadow-none'
        }`}
      >
        <span
          className={`hidden peer-checked:inline-block w-[5px] h-[9px] border-r-2 border-b-2 rotate-45 -translate-y-[1px] ${
            sub ? 'border-[var(--azul)]' : 'border-white'
          }`}
          aria-hidden="true"
        />
        {label}
      </span>
    </label>
  );
}
