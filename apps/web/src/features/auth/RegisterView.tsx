'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Button, IconButton, Note, useToast } from '@/components/ui';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { type MediaUploadStage, uploadMedia, validateMediaFile } from '@/lib/media';
import { AvatarPicker } from '@/features/profile/AvatarPicker';
import { formatMediaError, normalizeApiError } from './errors';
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
 * Create-account screen matching docs/designs/auth-profile.html (FR-001, FR-104, FR-105, AC-001, AC-025).
 */
export function RegisterView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status, setSession, setUser } = useAuth();
  const { showToast } = useToast();

  const rawNext = searchParams.get('next');
  const nextPath = getSafeNextPath(rawNext, '/explore');

  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadStage, setUploadStage] = useState<MediaUploadStage | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [accountCreated, setAccountCreated] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [usernameTakenError, setUsernameTakenError] = useState<string | null>(null);
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);

  const previewUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (status === 'authenticated' && !submitting && !accountCreated) {
      router.replace(nextPath);
    }
  }, [status, submitting, accountCreated, nextPath, router]);

  const handleSelectAvatar = (file: File) => {
    setAvatarError(null);
    try {
      validateMediaFile(file, 'profile_image');
    } catch (err) {
      setAvatarError(formatMediaError(err));
      return;
    }

    if (previewUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(file);
    previewUrlRef.current = nextUrl;
    setPreviewUrl(nextUrl);
    setSelectedFile(file);
  };

  const handleRemoveAvatar = () => {
    if (previewUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    setSelectedFile(null);
    setAvatarError(null);
    setUploadStage(null);
  };

  const uploadAndAttachAvatar = async (file: File): Promise<boolean> => {
    try {
      const upload = await uploadMedia(file, {
        purpose: 'profile_image',
        onStage: setUploadStage,
      });
      const updatedUser = await api.me.update({ avatarUploadId: upload.id });
      setUser(updatedUser);
      return true;
    } catch (err) {
      setUploadStage('rejected');
      setAvatarError(formatMediaError(err));
      return false;
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    // If registration already succeeded and user is retrying avatar upload:
    if (accountCreated) {
      if (!selectedFile) {
        router.replace(nextPath);
        return;
      }
      setSubmitting(true);
      setAvatarError(null);
      const ok = await uploadAndAttachAvatar(selectedFile);
      setSubmitting(false);
      if (ok) {
        showToast({ message: 'Account created and photo saved.', icon: 'check', tone: 'ok' });
        router.replace(nextPath);
      }
      return;
    }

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
      setAccountCreated(true);

      if (selectedFile) {
        const avatarOk = await uploadAndAttachAvatar(selectedFile);
        if (!avatarOk) {
          setSubmitting(false);
          return;
        }
      }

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
    <div className="flex-1 min-h-0 flex flex-col">
      <div className="flex items-center gap-[4px] py-[2px] pr-[10px] pl-[6px] min-h-[54px] flex-none">
        <IconButton
          label="Back to sign in"
          onClick={() => router.push(loginHref)}
        >
          <Icon name="back" />
        </IconButton>
        <h1 className="text-[20px] flex-1 leading-[1.1]">Create your account</h1>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-[20px] pb-[30px]">
        <AvatarPicker
          variant="register"
          name={displayName || username || 'Traveler'}
          previewUrl={previewUrl}
          stage={uploadStage}
          error={avatarError}
          disabled={submitting}
          hasPhoto={Boolean(selectedFile)}
          onSelectFile={handleSelectAvatar}
          onRemove={handleRemoveAvatar}
        />

        {accountCreated && avatarError ? (
          <Note variant="warn" className="mb-[14px]">
            <div>
              <strong>Your account is ready!</strong> Your photo could not be uploaded. You can
              choose another photo above or continue without one.
            </div>
          </Note>
        ) : null}

        {formError ? (
          <Note variant="err" className="mb-[14px]">
            {formError}
          </Note>
        ) : null}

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
              disabled={submitting || accountCreated}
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
            disabled={submitting || accountCreated}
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
              disabled={submitting || accountCreated}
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
              disabled={submitting || accountCreated}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldErrors((prev) => ({ ...prev, password: '' }));
              }}
              aria-invalid={Boolean(fieldErrors.password)}
              className={getInputClassName({ invalid: Boolean(fieldErrors.password) })}
            />
          </FormField>

          {accountCreated ? (
            <div className="space-y-2 mt-[8px]">
              <Button type="submit" loading={submitting}>
                {submitting ? 'Uploading photo…' : 'Retry photo upload'}
              </Button>
              <Button
                variant="alt"
                disabled={submitting}
                onClick={() => router.replace(nextPath)}
              >
                Continue without photo
              </Button>
            </div>
          ) : (
            <Button type="submit" loading={submitting} className="mt-[8px]">
              {submitting ? 'Creating account…' : 'Create account'}
            </Button>
          )}
        </form>

        {!accountCreated ? (
          <>
            <div className="flex items-center gap-[12px] text-[var(--ink3)] text-[13px] my-[16px] before:content-[''] before:flex-1 before:h-px before:bg-[var(--line)] after:content-[''] after:flex-1 after:h-px after:bg-[var(--line)]">
              or
            </div>

            <GoogleSignInButton
              label="Sign up with Google"
              disabled={submitting}
              onSuccess={(auth) => {
                setSession(auth);
                router.replace(nextPath);
              }}
              onError={(msg) => setFormError(msg)}
            />

            <p className="text-[12px] text-[var(--ink2)] text-center mt-[12px] mb-[14px]">
              With Google we pick a username for you. You can change it later.
            </p>

            <p className="text-[13px] text-[var(--ink2)] text-center mb-[16px]">
              Already have an account?{' '}
              <Link href={loginHref} className="font-bold text-[var(--azul)] hover:underline">
                Sign in
              </Link>
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}
