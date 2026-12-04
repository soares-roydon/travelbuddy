'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { Button, Note } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { normalizeApiError } from './errors';
import { FormField, getInputClassName } from './FormField';
import { GoogleSignInButton } from './GoogleSignInButton';
import { getSafeNextPath, validateEmail } from './validation';

/**
 * Sign-in screen matching docs/designs/auth-profile.html (FR-002, FR-003, AC-001).
 */
export function LoginView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status, setSession } = useAuth();

  const rawNext = searchParams.get('next');
  const nextPath = getSafeNextPath(rawNext, '/explore');
  const sessionExpired = searchParams.get('reason') === 'session_expired';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (status === 'authenticated') {
      router.replace(nextPath);
    }
  }, [status, nextPath, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const nextFieldErrors: Record<string, string> = {};
    const emailErr = validateEmail(email);
    if (emailErr) nextFieldErrors.email = emailErr;
    if (!password) nextFieldErrors.password = 'Password is required.';

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});

    try {
      const auth = await api.auth.login({
        email: email.trim().toLowerCase(),
        password,
      });
      setSession(auth);
      router.replace(nextPath);
    } catch (err) {
      const normalized = normalizeApiError(err, 'login');
      setFormError(normalized.message);
      setFieldErrors(normalized.fieldErrors);
    } finally {
      setSubmitting(false);
    }
  };

  const registerHref = rawNext
    ? `/register?next=${encodeURIComponent(nextPath)}`
    : '/register';

  return (
    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar bg-[var(--bg)] text-[var(--tx)] relative">
      <div className="tb-band h-[148px] w-full absolute inset-x-0 top-0 pointer-events-none" aria-hidden="true" />
      <div className="relative z-[1] px-[20px] pt-[34px] pb-[28px] max-w-[400px] mx-auto">
        <div className="flex flex-col items-center text-center mb-[20px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/favicon.svg"
            alt=""
            aria-hidden="true"
            className="w-[64px] h-[64px] rounded-[16px] border border-[var(--line)] shadow-[0_4px_14px_#0f1c2e14] bg-white mb-[14px]"
          />
          <h1 className="text-[24px] leading-[1.15] font-bold tracking-[-0.02em]">
            Welcome back
          </h1>
          <p className="text-[13.5px] leading-[1.45] text-[var(--mu)] mt-[4px]">
            Sign in to plan around what you love in Goa.
          </p>
        </div>

        <div className="rounded-[16px] border border-[var(--line)] bg-[var(--surf)] p-[18px] shadow-[0_2px_12px_#0f1c2e08]">
          {sessionExpired && !formError ? (
            <Note variant="info" className="mb-[14px]">
              Your session expired. Sign in again to continue.
            </Note>
          ) : null}

          {formError ? (
            <Note variant="err" className="mb-[14px]">
              {formError}
            </Note>
          ) : null}

          <form onSubmit={handleSubmit} noValidate>
            <FormField label="Email" htmlFor="login-email" error={fieldErrors.email}>
              <input
                id="login-email"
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

            <FormField label="Password" htmlFor="login-password" error={fieldErrors.password}>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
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

            <Button type="submit" size="lg" loading={submitting} className="mt-[6px]">
              {submitting ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>

          <div className="flex items-center gap-[12px] text-[var(--mu)] text-[12px] my-[14px] before:content-[''] before:flex-1 before:h-px before:bg-[var(--line)] after:content-[''] after:flex-1 after:h-px after:bg-[var(--line)]">
            or
          </div>

          <GoogleSignInButton
            label="Continue with Google"
            disabled={submitting}
            onSuccess={(auth) => {
              setSession(auth);
              router.replace(nextPath);
            }}
            onError={(msg) => setFormError(msg)}
          />
        </div>

        <p className="text-[13px] text-[var(--mu)] text-center mt-[18px] mb-[16px]">
          New here?{' '}
          <Link href={registerHref} className="font-semibold text-[var(--pri)] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
