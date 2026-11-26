'use client';

import { useRouter } from 'next/navigation';
import React, { useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Button, IconButton, Note, useToast } from '@/components/ui';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { normalizeApiError } from '@/features/auth/errors';
import { FormField, getInputClassName } from '@/features/auth/FormField';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';

/**
 * Account deletion screen (DELETE /v1/me, FR-006, FR-007, NFR-007).
 * Prompts for password when user has a password provider and requires explicit confirmation.
 */
function DeleteAccountContent() {
  const router = useRouter();
  const { user, setUser } = useAuth();
  const { showToast } = useToast();

  const [password, setPassword] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  if (!user) return null;

  const hasPassword = user.providers.includes('password');

  const handleRequestDelete = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setPasswordError(null);

    if (hasPassword && !password) {
      setPasswordError('Enter your password to delete your account.');
      return;
    }
    if (!acknowledged) {
      setFormError('Please confirm that you understand this action is permanent.');
      return;
    }
    setConfirming(true);
  };

  const handleConfirmDelete = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    setPasswordError(null);

    try {
      await api.me.deleteAccount(hasPassword ? { password } : {});
      setUser(null);
      showToast({ message: 'Your account has been deleted.', icon: 'check', tone: 'info' });
      router.replace('/login');
    } catch (err) {
      setConfirming(false);
      const normalized = normalizeApiError(err, 'delete');
      setFormError(normalized.message);
      if (normalized.fieldErrors.password) {
        setPasswordError(normalized.fieldErrors.password);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex items-center gap-[4px] py-[2px] pr-[10px] pl-[6px] min-h-[54px] flex-none">
        <IconButton label="Back to profile" onClick={() => router.push('/profile')}>
          <Icon name="back" />
        </IconButton>
        <h1 className="text-[20px] flex-1 leading-[1.1]">Delete account</h1>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-[20px] pt-[8px] pb-[28px]">
        <Note variant="err" className="mb-[18px]">
          <div>
            <b>This action is permanent.</b> Deleting <b>@{user.username}</b> removes your
            profile, saved itineraries, trip history, reviews, and uploaded photos.
          </div>
        </Note>

        {formError ? (
          <Note variant="err" className="mb-[14px]">
            {formError}
          </Note>
        ) : null}

        <form onSubmit={handleRequestDelete} noValidate>
          {hasPassword ? (
            <FormField
              label="Current password"
              htmlFor="delete-account-password"
              error={passwordError}
            >
              <input
                id="delete-account-password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                disabled={submitting}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setPasswordError(null);
                  setConfirming(false);
                }}
                aria-invalid={Boolean(passwordError)}
                className={getInputClassName({ invalid: Boolean(passwordError) })}
              />
            </FormField>
          ) : (
            <Note variant="info" className="mb-[14px]">
              You signed in with Google ({user.email}). Confirm below to permanently delete your
              account.
            </Note>
          )}

          <label className="flex items-start gap-3 py-2 mb-[18px] cursor-pointer text-[14px] text-[var(--ink)]">
            <input
              type="checkbox"
              checked={acknowledged}
              disabled={submitting}
              onChange={(e) => {
                setAcknowledged(e.target.checked);
                setFormError(null);
                setConfirming(false);
              }}
              className="mt-[2px] w-4 h-4 accent-[var(--lat)]"
            />
            <span>I understand my account and all data will be permanently deleted.</span>
          </label>

          {confirming ? (
            <div
              role="dialog"
              aria-label="Confirm account deletion"
              className="rounded-[16px] bg-white p-4 shadow-[0_0_0_1.5px_var(--lat)] space-y-3"
            >
              <p className="text-[14px] font-semibold text-[var(--ink)]">
                Are you sure you want to delete your account permanently?
              </p>
              <div className="flex gap-[10px]">
                <Button
                  variant="alt"
                  disabled={submitting}
                  onClick={() => setConfirming(false)}
                >
                  Cancel
                </Button>
                <Button
                  variant="danger"
                  loading={submitting}
                  onClick={() => void handleConfirmDelete()}
                >
                  {submitting ? 'Deleting…' : 'Confirm delete'}
                </Button>
              </div>
            </div>
          ) : (
            <Button type="submit" variant="danger">
              Delete my account
            </Button>
          )}
        </form>
      </div>
    </div>
  );
}

export function DeleteAccountView() {
  return (
    <AuthGuard>
      <DeleteAccountContent />
    </AuthGuard>
  );
}
