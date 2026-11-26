import React from 'react';

export type ButtonVariant = 'primary' | 'alt' | 'mango' | 'google' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'sm';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[var(--azul)] text-white hover:bg-[var(--azul-d)]',
  alt: 'bg-[var(--paper)] text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] hover:bg-[var(--azul-t)]/40',
  mango: 'bg-[var(--mango)] text-[#2B1D00] hover:brightness-95',
  google: 'bg-white text-[var(--ink)] shadow-[inset_0_0_0_1.5px_var(--line)] hover:bg-[var(--salt)]',
  danger: 'bg-[var(--paper)] text-[var(--lat)] shadow-[inset_0_0_0_1.5px_var(--lat)] hover:bg-[var(--lat-t)]',
  ghost: 'bg-transparent text-[var(--azul)] hover:bg-[var(--azul-t)]/50',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'h-[50px] rounded-[14px] px-4 text-[15.5px]',
  sm: 'h-[40px] rounded-[12px] px-3 text-[13.5px] whitespace-nowrap',
};

/**
 * Primary action button aligned with docs/designs/tokens.css (.btn).
 */
export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = true,
  loading = false,
  disabled,
  type = 'button',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <button
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center gap-2 font-bold transition-[filter,background-color] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)] disabled:cursor-not-allowed disabled:bg-[var(--line)] disabled:text-[var(--ink3)] disabled:shadow-none ${
        fullWidth ? 'w-full' : 'w-auto'
      } ${SIZE_CLASSES[size]} ${isDisabled ? '' : VARIANT_CLASSES[variant]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'fab';
  label: string;
}

/**
 * 44x44px touch-target icon button (.iconbtn / .iconbtn.fab).
 */
export function IconButton({
  variant = 'default',
  label,
  type = 'button',
  className = '',
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      className={`w-[44px] h-[44px] rounded-[14px] grid place-items-center flex-none text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)] ${
        variant === 'fab'
          ? 'bg-[var(--paper)] shadow-[0_2px_10px_rgba(16,32,80,0.2)]'
          : 'hover:bg-[var(--azul-t)]/50'
      } ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface TextButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: 'default' | 'danger' | 'mango';
}

/**
 * Inline text action button (.textbtn).
 */
export function TextButton({
  tone = 'default',
  type = 'button',
  className = '',
  children,
  ...rest
}: TextButtonProps) {
  const toneClass =
    tone === 'danger'
      ? 'text-[var(--lat)]'
      : tone === 'mango'
        ? 'text-[var(--mango)]'
        : 'text-[var(--azul)]';
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-bold text-[15px] px-2 py-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)] disabled:opacity-50 ${toneClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
