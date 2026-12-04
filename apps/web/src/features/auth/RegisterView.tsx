'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Button, IconButton, Note } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { normalizeApiError } from './errors';
import { FormField, getInputClassName } from './FormField';
import { GoogleSignInButton } from './GoogleSignInButton';
import { UsernameField } from './UsernameField';
import {
  generateUsernameSuggestions,
  getSafeNextPath,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsernameFormat,
} from './validation';

/**
 * Create-account screen matching docs/designs/travelbuddy-redesign.html
 * (Google option first, clean email form without photo picker; add avatar later in Profile).
 */
export function RegisterView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status, setSession } = useAuth();

  const rawNext = searchParams.get('next');
  const nextPath = getSafeNextPath(rawNext, '/explore');

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [usernameTakenError, setUsernameTakenError] = useState<string | null>(null);
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (status === 'authenticated' && !submitting) {
      router.replace(nextPath);
    }
  }, [status, submitting, nextPath, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const nextFieldErrors: Record<string, string> = {};
    const dnErr = validateDisplayName(displayName);
    if (dnErr) nextFieldErrors.displayName = dnErr;

    const normalizedUsername = username.trim().toLowerCase();
    const unErr = validateUsernameFormat(normalizedUsername);
    if (unErr) nextFieldErrors.username = unErr;

    const emailErr = validateEmail(email);
    if (emailErr) nextFieldErrors.email = emailErr;

    const pwErr = validatePassword(password);
    if (pwErr) nextFieldErrors.password = pwErr;

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});
    setUsernameTakenError(null);
    setUsernameSuggestions([]);

    try {
      const auth = await api.auth.register({
        email: email.trim().toLowerCase(),
        password,
        username: normalizedUsername,
        displayName: displayName.trim(),
      });
      setSession(auth);
      router.replace(nextPath);
    } catch (err) {
      const normalized = normalizeApiError(err, 'register', { username: normalizedUsername });
      if (normalized.code === 'username_taken') {
        setUsernameTakenError(normalized.message);
        setUsernameSuggestions(generateUsernameSuggestions(normalizedUsername, displayName));
        setFormError(null);
      } else {
        setFormError(normalized.message);
        setFieldErrors(normalized.fieldErrors);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const loginHref = rawNext ? `/login?next=${encodeURIComponent(nextPath)}` : '/login';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
      <div className="flex items-center justify-between py-[6px] px-[8px] min-h-[52px] flex-none bg-[var(--surf)] border-b border-[var(--line)]">
        <IconButton label="Back to sign in" onClick={() => router.push(loginHref)}>
          <Icon name="back" />
        </IconButton>
        <span className="text-[14px] font-semibold text-[var(--tx)]">Sign up</span>
        <span className="w-[36px]" aria-hidden="true" />
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar relative">
        <div className="tb-band h-[112px] w-full absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true" />

        <div className="relative z-[1] px-[20px] pt-[22px] pb-[30px] max-w-[400px] mx-auto">
          <div className="flex flex-col items-center text-center mb-[18px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/favicon.svg"
              alt=""
              aria-hidden="true"
              className="w-[56px] h-[56px] rounded-[14px] border border-[var(--line)] shadow-[0_4px_14px_#0f1c2e14] bg-white mb-[12px]"
            />
            <h1 className="text-[22px] font-bold tracking-[-0.02em] leading-[1.2]">
              Create your account
            </h1>
            <p className="text-[13px] text-[var(--mu)] mt-[4px]">
              Save itineraries, track live trips, and review Goa places.
            </p>
          </div>

          <div className="rounded-[16px] border border-[var(--line)] bg-[var(--surf)] p-[18px] shadow-[0_2px_12px_#0f1c2e08]">
            {formError ? (
              <Note variant="err" className="mb-[14px]">
                {formError}
              </Note>
            ) : null}

            <GoogleSignInButton
              label="Continue with Google"
              disabled={submitting}
              onSuccess={(auth) => {
                setSession(auth);
                router.replace(nextPath);
              }}
              onError={(msg) => setFormError(msg)}
            />

            <p className="text-[12px] text-[var(--mu)] text-center mt-[10px]">
              With Google we pick a username for you. You can change it later.
            </p>

            <div className="flex items-center gap-[12px] text-[var(--mu)] text-[12px] my-[14px] before:content-[''] before:flex-1 before:h-px before:bg-[var(--line)] after:content-[''] after:flex-1 after:h-px after:bg-[var(--line)]">
              or use email
            </div>

            <form onSubmit={handleSubmit} noValidate>
              <FormField
                label="Display name"
                htmlFor="register-display-name"
                error={fieldErrors.displayName}
              >
                <input
                  id="register-display-name"
                  name="displayName"
                  type="text"
                  autoComplete="name"
                  maxLength={50}
                  value={displayName}
                  disabled={submitting}
                  onChange={(e) => {
                    setDisplayName(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, displayName: '' }));
                  }}
                  aria-invalid={Boolean(fieldErrors.displayName)}
                  className={getInputClassName({ invalid: Boolean(fieldErrors.displayName) })}
                />
              </FormField>

              <UsernameField
                id="register-username"
                value={username}
                disabled={submitting}
                takenError={usernameTakenError ?? fieldErrors.username ?? null}
                suggestions={usernameSuggestions}
                onChange={(next) => {
                  setUsername(next);
                  setUsernameTakenError(null);
                  setUsernameSuggestions([]);
                  setFieldErrors((prev) => ({ ...prev, username: '' }));
                }}
                onPickSuggestion={(suggestion) => {
                  setUsername(suggestion);
                  setUsernameTakenError(null);
                  setUsernameSuggestions([]);
                  setFieldErrors((prev) => ({ ...prev, username: '' }));
                }}
              />

              <FormField label="Email" htmlFor="register-email" error={fieldErrors.email}>
                <input
                  id="register-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  disabled={submitting}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, email: '' }));
                  }}
                  aria-invalid={Boolean(fieldErrors.email)}
                  className={getInputClassName({ invalid: Boolean(fieldErrors.email) })}
                />
              </FormField>

              <FormField
                label="Password"
                htmlFor="register-password"
                error={fieldErrors.password}
                hint={`At least ${PASSWORD_MIN_LENGTH} characters (max ${PASSWORD_MAX_LENGTH}).`}
              >
                <input
                  id="register-password"
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  disabled={submitting}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    setFieldErrors((prev) => ({ ...prev, password: '' }));
                  }}
                  aria-invalid={Boolean(fieldErrors.password)}
                  className={getInputClassName({ invalid: Boolean(fieldErrors.password) })}
                />
              </FormField>

              <Button type="submit" size="lg" loading={submitting} className="mt-[8px]">
                {submitting ? 'Creating account…' : 'Create account'}
              </Button>
            </form>

            <p className="text-[12px] text-[var(--mu)] text-center mt-[12px]">
              Add a profile photo later in Profile.
            </p>
          </div>

          <p className="text-[13px] text-[var(--mu)] text-center mt-[16px] mb-[8px]">
            Already have an account?{' '}
            <Link href={loginHref} className="font-semibold text-[var(--pri)] hover:underline">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
