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
  primary: 'bg-[var(--pri)] text-[var(--prt)] border border-[var(--pri)] hover:opacity-90',
  alt: 'bg-[var(--bg)] text-[var(--tx)] border border-[var(--line)] hover:bg-[var(--bg2)]',
  mango: 'bg-[var(--pri)] text-[var(--prt)] border border-[var(--pri)] hover:opacity-90',
  google: 'bg-[var(--bg)] text-[var(--tx)] border border-[var(--line)] hover:bg-[var(--bg2)]',
  danger: 'bg-[var(--bg)] text-[var(--bad)] border border-[var(--line)] hover:bg-[var(--bad-t)]',
  ghost: 'bg-transparent text-[var(--tx)] border border-transparent hover:bg-[var(--bg2)]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  md: 'h-[40px] rounded-[8px] px-[14px] text-[13px]',
  sm: 'h-[32px] rounded-[8px] px-3 text-[13px] whitespace-nowrap',
};

/**
 * Minimal action button matching docs/designs/new/travelbuddy.html (.btn / .btn.pri / .btn.sm).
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
      className={`inline-flex items-center justify-center gap-[6px] font-medium transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] disabled:cursor-not-allowed disabled:opacity-40 ${
        fullWidth ? 'w-full' : 'w-auto'
      } ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]} ${className}`.trim()}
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
 * Compact square icon button matching docs/designs/new/travelbuddy.html (.btn.ic / .fab / .hb).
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
      className={`rounded-[10px] grid place-items-center flex-none text-[var(--tx)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] ${
        variant === 'fab'
          ? 'w-[40px] h-[40px] bg-[var(--bg)] border border-[var(--line)] shadow-[0_2px_8px_#0000000d]'
          : 'w-[36px] h-[36px] hover:bg-[var(--bg2)]'
      } ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface TextButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: 'default' | 'danger' | 'mango';
  size?: 'md' | 'sm';
}

/**
 * Inline text action button (.link).
 */
export function TextButton({
  tone = 'default',
  size = 'md',
  type = 'button',
  className = '',
  children,
  ...rest
}: TextButtonProps) {
  const toneClass =
    tone === 'danger'
      ? 'text-[var(--bad)]'
      : tone === 'mango'
        ? 'text-[var(--prt)] underline'
        : 'text-[var(--tx)]';
  const sizeClass = size === 'sm' ? 'text-[12px] px-2 py-1' : 'text-[13px] px-2 py-1.5';
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-medium rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] disabled:opacity-40 ${sizeClass} ${toneClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
