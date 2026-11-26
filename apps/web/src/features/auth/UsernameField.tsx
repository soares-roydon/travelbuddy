'use client';

import React from 'react';
import { Icon } from '@/components/svg/Icon';
import { Chip } from '@/components/ui';
import { getInputClassName } from './FormField';
import { normalizeUsernameInput, validateUsernameFormat } from './validation';

export interface UsernameFieldProps {
  id?: string;
  value: string;
  onChange: (next: string) => void;
  takenError?: string | null;
  suggestions?: string[];
  onPickSuggestion?: (suggestion: string) => void;
  showFormatHint?: boolean;
  disabled?: boolean;
}

/**
 * Shared @username input matching docs/designs/auth-profile.html (.iw, .pre, .end, .help, .chip).
 * Validates ^[a-z0-9_]{3,30}$ client-side and surfaces server 409 username_taken suggestions.
 */
export function UsernameField({
  id = 'username-input',
  value,
  onChange,
  takenError = null,
  suggestions = [],
  onPickSuggestion,
  showFormatHint = true,
  disabled = false,
}: UsernameFieldProps) {
  const formatError = value.length > 0 ? validateUsernameFormat(value) : null;
  const isValidFormat = value.length > 0 && formatError === null;
  const activeError = takenError ?? formatError;
  const hasError = Boolean(activeError);

  return (
    <div className="block mb-[14px]">
      <label
        htmlFor={id}
        className="block font-semibold text-[13px] text-[var(--ink2)] mb-[6px]"
      >
        Username
      </label>
      <div className="relative">
        <span
          aria-hidden="true"
          className="absolute left-[14px] top-0 h-[52px] grid place-items-center text-[var(--ink3)] font-medium text-[16px] pointer-events-none"
        >
          @
        </span>
        <input
          id={id}
          name="username"
          type="text"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="username"
          spellCheck={false}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(normalizeUsernameInput(e.target.value))}
          aria-invalid={hasError}
          aria-describedby={`${id}-help`}
          className={getInputClassName({
            invalid: hasError,
            withPrefix: true,
            withTrailing: true,
          })}
        />
        {hasError ? (
          <span
            aria-hidden="true"
            className="absolute right-[12px] top-0 h-[52px] grid place-items-center text-[var(--lat)] pointer-events-none"
          >
            <Icon name="x" />
          </span>
        ) : isValidFormat ? (
          <span
            aria-hidden="true"
            className="absolute right-[12px] top-0 h-[52px] grid place-items-center text-[var(--palm)] pointer-events-none"
          >
            <Icon name="check" />
          </span>
        ) : null}
      </div>

      {activeError ? (
        <div
          id={`${id}-help`}
          role="alert"
          className="flex gap-[6px] items-start text-[12.5px] mt-[6px] leading-[1.35] text-[var(--lat)]"
        >
          <Icon name="info" size="xs" className="mt-[2px]" />
          <span>{activeError}</span>
        </div>
      ) : isValidFormat && showFormatHint ? (
        <div
          id={`${id}-help`}
          className="flex gap-[6px] items-start text-[12.5px] mt-[6px] leading-[1.35] text-[var(--palm)]"
        >
          <span>@{value} looks good. Letters, numbers and underscores only.</span>
        </div>
      ) : (
        <div
          id={`${id}-help`}
          className="flex gap-[6px] items-start text-[12.5px] mt-[6px] leading-[1.35] text-[var(--ink2)]"
        >
          <span>3–30 lowercase letters, numbers, or underscores.</span>
        </div>
      )}

      {takenError && suggestions.length > 0 ? (
        <div className="flex flex-wrap gap-[8px] mt-[8px]" role="group" aria-label="Username suggestions">
          {suggestions.map((suggestion) => (
            <Chip
              key={suggestion}
              onClick={() => {
                if (onPickSuggestion) {
                  onPickSuggestion(suggestion);
                } else {
                  onChange(suggestion);
                }
              }}
            >
              {suggestion}
            </Chip>
          ))}
        </div>
      ) : null}
    </div>
  );
}
