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
        className="block font-semibold text-[13px] text-[var(--ink2)] mb-[6px]"
      >
        {label}
      </label>
      {children}
      {error ? (
        <div role="alert" className="flex gap-[6px] items-start text-[12.5px] mt-[6px] leading-[1.35] text-[var(--lat)]">
          <Icon name="info" size="xs" className="mt-[2px]" />
          <span>{error}</span>
        </div>
      ) : hint ? (
        <div className="flex gap-[6px] items-start text-[12.5px] mt-[6px] leading-[1.35] text-[var(--ink2)]">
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
    ? 'border-[var(--lat)] shadow-[0_0_0_3px_var(--lat-t)] bg-white text-[var(--ink)]'
    : readOnly
      ? 'border-[var(--line)] bg-[#EEF2F8] text-[var(--ink2)]'
      : 'border-[var(--line)] bg-white text-[var(--ink)] focus:outline-none focus:border-[var(--azul)] focus:shadow-[0_0_0_3px_var(--azul-t)]';

  return `w-full h-[52px] rounded-[14px] border-[1.5px] text-[16px] font-medium ${
    withPrefix ? 'pl-[30px]' : 'pl-[14px]'
  } ${withTrailing ? 'pr-[42px]' : 'pr-[14px]'} ${stateClasses}`.trim();
}
