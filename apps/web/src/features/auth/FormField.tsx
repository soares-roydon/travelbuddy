import React from 'react';
import { Icon } from '@/components/svg/Icon';

export interface FormFieldProps {
  label: string;
  htmlFor: string;
  error?: string | null;
  hint?: string | null;
  readOnly?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Shared form field wrapper aligned with docs/designs/tokens.css (.field, .help).
 */
export function FormField({
  label,
  htmlFor,
  error,
  hint,
  className = '',
  children,
}: FormFieldProps) {
  return (
    <div className={`block mb-[14px] ${className}`.trim()}>
      <label
        htmlFor={htmlFor}
        className="block font-semibold text-[12px] text-[var(--mu)] mb-[6px]"
      >
        {label}
      </label>
      {children}
      {error ? (
        <div role="alert" className="flex gap-[6px] items-start text-[12px] mt-[6px] leading-[1.35] text-[var(--bad)]">
          <Icon name="info" size="xs" className="mt-[2px]" />
          <span>{error}</span>
        </div>
      ) : hint ? (
        <div className="flex gap-[6px] items-start text-[12px] mt-[6px] leading-[1.35] text-[var(--mu)]">
          <span>{hint}</span>
        </div>
      ) : null}
    </div>
  );
}

export function getInputClassName(options?: {
  invalid?: boolean;
  readOnly?: boolean;
  withPrefix?: boolean;
  withTrailing?: boolean;
}): string {
  const { invalid = false, readOnly = false, withPrefix = false, withTrailing = false } = options ?? {};
  const stateClasses = invalid
    ? 'border-[var(--bad)] bg-[var(--surf)] text-[var(--tx)]'
    : readOnly
      ? 'border-[var(--line)] bg-[var(--sub)] text-[var(--mu)]'
      : 'border-[var(--line)] bg-[var(--surf)] text-[var(--tx)] focus:outline-none focus:border-[var(--pri)]';

  return `w-full h-[44px] rounded-[10px] border text-[14px] ${
    withPrefix ? 'pl-[30px]' : 'pl-[13px]'
  } ${withTrailing ? 'pr-[42px]' : 'pr-[13px]'} ${stateClasses}`.trim();
}
