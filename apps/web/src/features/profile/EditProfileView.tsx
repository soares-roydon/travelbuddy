'use client';

import type { UpdateMeBody } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { IconButton, Note, TextButton, useToast } from '@/components/ui';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { formatMediaError, normalizeApiError } from '@/features/auth/errors';
import { FormField, getInputClassName } from '@/features/auth/FormField';
import { UsernameField } from '@/features/auth/UsernameField';
import {
  generateUsernameSuggestions,
  validateDisplayName,
  validateUsernameFormat,
} from '@/features/auth/validation';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { type MediaUploadStage, uploadMedia } from '@/lib/media';
import { AvatarPicker } from './AvatarPicker';

/**
 * Edit Profile screen matching docs/designs/auth-profile.html
 * (FR-006, FR-104, FR-105, FR-106, AC-025).
 */
function EditProfileContent() {
  const router = useRouter();
  const { user, setUser } = useAuth();
  const { showToast } = useToast();

  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [username, setUsername] = useState(user?.username ?? '');

  const [previewUrl, setPreviewUrl] = useState<string | null>(user?.avatarUrl ?? null);
  const [pendingAvatarUploadId, setPendingAvatarUploadId] = useState<string | null | undefined>(
    undefined,
  );
  const [uploadStage, setUploadStage] = useState<MediaUploadStage | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [displayNameError, setDisplayNameError] = useState<string | null>(null);
  const [usernameTakenError, setUsernameTakenError] = useState<string | null>(null);
  const [usernameSuggestions, setUsernameSuggestions] = useState<string[]>([]);

  const objectUrlRef = useRef<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const initializedUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (user && initializedUserIdRef.current !== user.id) {
      initializedUserIdRef.current = user.id;
      setDisplayName(user.displayName);
      setUsername(user.username);
      setPreviewUrl(user.avatarUrl);
    }
  }, [user]);

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort();
      if (objectUrlRef.current && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  if (!user) return null;

  const isUploadingPhoto =
    uploadStage === 'validating' ||
    uploadStage === 'requesting_ticket' ||
    uploadStage === 'uploading' ||
    uploadStage === 'completing' ||
    uploadStage === 'processing';

  const handleSelectAvatar = async (file: File) => {
    uploadAbortRef.current?.abort();
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    setAvatarError(null);
    setFormError(null);

    if (objectUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }

    try {
      const tempPreview = URL.createObjectURL(file);
      objectUrlRef.current = tempPreview;
      setPreviewUrl(tempPreview);

      const uploaded = await uploadMedia(file, {
        purpose: 'profile_image',
        onStage: setUploadStage,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;
      setPendingAvatarUploadId(uploaded.id);
      if (uploaded.avatarUrls?.medium) {
        setPreviewUrl(uploaded.avatarUrls.medium);
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setUploadStage('rejected');
      setAvatarError(formatMediaError(err));
      setPreviewUrl(pendingAvatarUploadId === null ? null : user.avatarUrl);
    }
  };

  const handleRemoveAvatar = () => {
    uploadAbortRef.current?.abort();
    if (objectUrlRef.current && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setUploadStage(null);
    setAvatarError(null);
    setPreviewUrl(null);
    setPendingAvatarUploadId(null);
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving || isUploadingPhoto) return;

    const dnErr = validateDisplayName(displayName);
    if (dnErr) {
      setDisplayNameError(dnErr);
      return;
    }

    const normalizedUsername = username.trim().toLowerCase();
    const unErr = validateUsernameFormat(normalizedUsername);
    if (unErr) {
      setUsernameTakenError(unErr);
      return;
    }

    const body: UpdateMeBody = {};
    if (displayName.trim() !== user.displayName) {
      body.displayName = displayName.trim();
    }
    if (normalizedUsername !== user.username) {
      body.username = normalizedUsername;
    }
    if (pendingAvatarUploadId !== undefined) {
      body.avatarUploadId = pendingAvatarUploadId;
    }

    if (Object.keys(body).length === 0) {
      if (avatarError) {
        setFormError(avatarError);
        return;
      }
      router.push('/profile');
      return;
    }

    setSaving(true);
    setFormError(null);
    setDisplayNameError(null);
    setUsernameTakenError(null);
    setUsernameSuggestions([]);

    try {
      const updated = await api.me.update(body);
      setUser(updated);
      showToast({ message: 'Profile updated.', icon: 'check', tone: 'ok' });
      router.push('/profile');
    } catch (err) {
      const normalized = normalizeApiError(err, 'profile', { username: normalizedUsername });
      if (normalized.code === 'username_taken') {
        setUsernameTakenError(normalized.message);
        setUsernameSuggestions(generateUsernameSuggestions(normalizedUsername, displayName));
      } else {
        setFormError(normalized.message);
        if (normalized.fieldErrors.displayName) {
          setDisplayNameError(normalized.fieldErrors.displayName);
        }
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)] text-[var(--tx)]">
      <div className="flex items-center gap-[4px] py-[4px] pr-[10px] pl-[6px] min-h-[54px] flex-none bg-[var(--surf)] border-b border-[var(--line)]">
        <IconButton label="Close" onClick={() => router.push('/profile')}>
          <Icon name="x" />
        </IconButton>
        <h1 className="text-[18px] font-semibold tracking-[-0.015em] flex-1 leading-[1.1]">
          Edit profile
        </h1>
        <TextButton
          disabled={saving || isUploadingPhoto}
          onClick={() => void handleSave()}
        >
          {saving ? 'Saving…' : 'Save'}
        </TextButton>
      </div>

      <form
        onSubmit={(e) => void handleSave(e)}
        noValidate
        className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-[20px] pt-[12px] pb-[28px]"
      >
        <AvatarPicker
          variant="edit"
          name={displayName || user.displayName}
          previewUrl={previewUrl}
          stage={uploadStage}
          error={avatarError}
          disabled={saving}
          hasPhoto={Boolean(previewUrl)}
          onSelectFile={(file) => void handleSelectAvatar(file)}
          onRemove={handleRemoveAvatar}
        />

        {formError ? (
          <Note variant="err" className="mb-[14px]">
            {formError}
          </Note>
        ) : null}

        <FormField
          label="Display name"
          htmlFor="edit-display-name"
          error={displayNameError}
        >
          <input
            id="edit-display-name"
            name="displayName"
            type="text"
            maxLength={50}
            value={displayName}
            disabled={saving}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setDisplayNameError(null);
            }}
            aria-invalid={Boolean(displayNameError)}
            className={getInputClassName({ invalid: Boolean(displayNameError) })}
          />
        </FormField>

        <UsernameField
          id="edit-username"
          value={username}
          disabled={saving}
          takenError={usernameTakenError}
          suggestions={usernameSuggestions}
          showFormatHint={false}
          onChange={(next) => {
            setUsername(next);
            setUsernameTakenError(null);
            setUsernameSuggestions([]);
          }}
          onPickSuggestion={(suggestion) => {
            setUsername(suggestion);
            setUsernameTakenError(null);
            setUsernameSuggestions([]);
          }}
        />

        <FormField label="Email" htmlFor="edit-email" className="mt-[18px]">
          <input
            id="edit-email"
            type="email"
            value={user.email}
            readOnly
            aria-readonly="true"
            className={getInputClassName({ readOnly: true })}
          />
        </FormField>

        <Note variant="info" className="mt-2">
          Your photo, display name and username show on the reviews you write.
        </Note>

        <div className="mt-[20px] rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)] px-[14px]">
          {user.providers.includes('password') ? (
            <Link
              href="/profile/password"
              className="flex items-center justify-between py-[12px] border-b border-[var(--line)] text-[14px] text-[var(--tx)]"
            >
              <span>Change password</span>
              <Icon name="next" size="sm" className="text-[var(--mu)]" />
            </Link>
          ) : null}
          <Link
            href="/profile/delete"
            className="flex items-center justify-between py-[12px] text-[14px] text-[var(--bad)]"
          >
            <span>Delete account</span>
            <Icon name="next" size="sm" className="text-[var(--mu)]" />
          </Link>
        </div>

        <div className="h-[28px]" />
      </form>
    </div>
  );
}

export function EditProfileView() {
  return (
    <AuthGuard>
      <EditProfileContent />
    </AuthGuard>
  );
}
