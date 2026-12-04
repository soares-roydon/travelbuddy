'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Button, IconButton, Note, useToast } from '@/components/ui';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { normalizeApiError } from '@/features/auth/errors';
import { FormField, getInputClassName } from '@/features/auth/FormField';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  validatePassword,
} from '@/features/auth/validation';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/**
 * Change Password screen (POST /v1/me/password, FR-006, NFR-005, NFR-007).
 * Handles Google-only accounts (!providers.includes('password') or 409 no_password_set).
 */
function ChangePasswordContent() {
  const router = useRouter();
  const { user } = useAuth();
  const { showToast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (!user) return null;

  const hasPassword = user.providers.includes('password');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const nextFieldErrors: Record<string, string> = {};
    if (!currentPassword) {
      nextFieldErrors.currentPassword = 'Current password is required.';
    }
    const newPwErr = validatePassword(newPassword, 'New password');
    if (newPwErr) {
      nextFieldErrors.newPassword = newPwErr;
    }
    if (confirmPassword !== newPassword) {
      nextFieldErrors.confirmPassword = 'New passwords do not match.';
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      setFormError(null);
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setFieldErrors({});

    try {
      await api.me.changePassword({ currentPassword, newPassword });
      showToast({ message: 'Password updated.', icon: 'check', tone: 'ok' });
      router.push('/profile');
    } catch (err) {
      const normalized = normalizeApiError(err, 'password');
      setFormError(normalized.message);
      setFieldErrors(normalized.fieldErrors);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
      <div className="flex items-center gap-[4px] py-[4px] pr-[10px] pl-[6px] min-h-[54px] flex-none bg-[var(--surf)] border-b border-[var(--line)]">
        <IconButton label="Back to profile" onClick={() => router.push('/profile')}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-[18px] font-semibold tracking-[-0.015em] flex-1 leading-[1.1]">
          Change password
        </h1>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-[20px] pt-[14px] pb-[28px]">
        {!hasPassword ? (
          <div className="space-y-4">
            <Note variant="info">
              Your account signs in with Google, so you don&apos;t have a TravelBuddy password to
              change.
            </Note>
            <Link href="/profile" className="block">
              <Button variant="alt">Back to profile</Button>
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} noValidate>
            {formError ? (
              <Note variant="err" className="mb-[14px]">
                {formError}
              </Note>
            ) : null}

            <FormField
              label="Current password"
              htmlFor="current-password"
              error={fieldErrors.currentPassword}
            >
              <input
                id="current-password"
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                disabled={submitting}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, currentPassword: '' }));
                }}
                aria-invalid={Boolean(fieldErrors.currentPassword)}
                className={getInputClassName({ invalid: Boolean(fieldErrors.currentPassword) })}
              />
            </FormField>

            <FormField
              label="New password"
              htmlFor="new-password"
              error={fieldErrors.newPassword}
              hint={`At least ${PASSWORD_MIN_LENGTH} characters (max ${PASSWORD_MAX_LENGTH}).`}
            >
              <input
                id="new-password"
                name="newPassword"
                type="password"
                autoComplete="new-password"
                value={newPassword}
                disabled={submitting}
                onChange={(e) => {
                  setNewPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, newPassword: '' }));
                }}
                aria-invalid={Boolean(fieldErrors.newPassword)}
                className={getInputClassName({ invalid: Boolean(fieldErrors.newPassword) })}
              />
            </FormField>

            <FormField
              label="Confirm new password"
              htmlFor="confirm-new-password"
              error={fieldErrors.confirmPassword}
            >
              <input
                id="confirm-new-password"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                disabled={submitting}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
                }}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                className={getInputClassName({ invalid: Boolean(fieldErrors.confirmPassword) })}
              />
            </FormField>

            <Button type="submit" loading={submitting} className="mt-2">
              {submitting ? 'Updating password…' : 'Update password'}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

export function ChangePasswordView() {
  return (
    <AuthGuard>
      <ChangePasswordContent />
    </AuthGuard>
  );
}
