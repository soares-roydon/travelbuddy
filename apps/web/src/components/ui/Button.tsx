import React from 'react';

export type ButtonVariant = 'primary' | 'alt' | 'mango' | 'google' | 'danger' | 'ghost';
export type ButtonSize = 'md' | 'sm' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-[var(--pri)] text-[var(--prt)] border border-[var(--pri)] hover:opacity-92',
  alt: 'bg-[var(--surf)] text-[var(--tx)] border border-[var(--line)] hover:bg-[var(--sub)]',
  mango: 'bg-[var(--pri)] text-[var(--prt)] border border-[var(--pri)] hover:opacity-92',
  google: 'bg-[var(--surf)] text-[var(--tx)] border border-[var(--line)] hover:bg-[var(--sub)]',
  danger: 'bg-[var(--surf)] text-[var(--bad)] border border-[var(--line)] hover:bg-[var(--bad-t)]',
  ghost: 'bg-transparent text-[var(--tx)] border border-transparent hover:bg-[var(--sub)]',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'h-[34px] rounded-[9px] px-3 text-[13px] whitespace-nowrap',
  md: 'h-[42px] rounded-[10px] px-4 text-[14px]',
  lg: 'h-[48px] rounded-[12px] px-4 text-[14px]',
};

/**
 * Primary and secondary action button matching docs/designs/travelbuddy-redesign.html (.btn).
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
      className={`inline-flex items-center justify-center gap-2 font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)] disabled:cursor-not-allowed disabled:opacity-40 ${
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
 * Compact square icon button matching docs/designs/travelbuddy-redesign.html (.ib / .fab).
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
      className={`grid place-items-center flex-none text-[var(--tx)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)] ${
        variant === 'fab'
          ? 'w-[42px] h-[42px] rounded-[12px] bg-[var(--surf)] border border-[var(--line)] shadow-[0_2px_10px_#0f1c2e14] hover:bg-[var(--sub)]'
          : 'w-[36px] h-[36px] rounded-[10px] hover:bg-[var(--sub)]'
      } ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}

export interface TextButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: 'default' | 'primary' | 'danger' | 'mango';
  size?: 'md' | 'sm';
}

/**
 * Inline text action button (.lk).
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
        : tone === 'primary'
          ? 'text-[var(--pri)]'
          : 'text-[var(--pri)]';
  const sizeClass = size === 'sm' ? 'text-[12px] px-2 py-1' : 'text-[13px] px-2 py-1.5';
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center font-semibold rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)] disabled:opacity-40 ${sizeClass} ${toneClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </button>
  );
}
