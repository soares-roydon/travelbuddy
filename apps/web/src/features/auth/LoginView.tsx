'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useState } from 'react';
import { AzulejoBackdrop, Icon } from '@/components/svg/Icon';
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
    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
      <div className="relative h-[276px] flex-none">
        <AzulejoBackdrop className="absolute inset-0" />
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-[120px] pointer-events-none"
          style={{
            background: 'linear-gradient(to bottom, rgba(245,248,252,0), var(--salt) 88%)',
          }}
        />
        <div className="absolute left-[20px] bottom-[6px] z-[2] flex items-center gap-[12px]">
          <span className="w-[48px] h-[48px] rounded-[14px] bg-[var(--azul)] text-white grid place-items-center shadow-[inset_0_0_0_2px_var(--azul),inset_0_0_0_3.5px_var(--azul-m)]">
            <Icon name="compass" size="lg" />
          </span>
          <b className="font-[family-name:var(--f-d)] font-bold text-[34px] leading-none tracking-[-0.035em] text-[var(--azul-d)]">
            TravelBuddy
          </b>
        </div>
      </div>

      <div className="px-[20px] pt-[6px] pb-[28px]">
        <h1 className="text-[27px] leading-[1.08] font-bold tracking-[-0.028em]">
          Welcome back
        </h1>
        <p className="text-[15px] leading-[1.45] text-[var(--ink2)] mt-[6px] mb-[20px]">
          Sign in to plan around what you love in Goa.
        </p>

        {sessionExpired && !formError ? (
          <Note variant="info" className="mb-[16px]">
            Your session expired. Sign in again to continue.
          </Note>
        ) : null}

        {formError ? (
          <Note variant="err" className="mb-[16px]">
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

          <Button type="submit" loading={submitting} className="mt-[6px]">
            {submitting ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>

        <div className="flex items-center gap-[12px] text-[var(--ink3)] text-[13px] my-[16px] before:content-[''] before:flex-1 before:h-px before:bg-[var(--line)] after:content-[''] after:flex-1 after:h-px after:bg-[var(--line)]">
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

        <p className="text-[13px] text-[var(--ink2)] text-center mt-[18px] mb-[28px]">
          New here?{' '}
          <Link href={registerHref} className="font-bold text-[var(--azul)] hover:underline">
            Create an account
          </Link>
        </p>
      </div>
    </div>
  );
}
