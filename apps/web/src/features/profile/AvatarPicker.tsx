'use client';

import React, { useEffect, useId, useRef } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Avatar, Note, TextButton } from '@/components/ui';
import type { MediaUploadStage } from '@/lib/media';

export interface AvatarPickerProps {
  variant: 'register' | 'edit';
  name: string;
  previewUrl: string | null;
  stage?: MediaUploadStage | null;
  error?: string | null;
  disabled?: boolean;
  hasPhoto: boolean;
  onSelectFile: (file: File) => void;
  onRemove?: () => void;
}

const STAGE_LABELS: Record<MediaUploadStage, string> = {
  validating: 'Checking image…',
  requesting_ticket: 'Preparing upload…',
  uploading: 'Uploading photo…',
  completing: 'Finalizing upload…',
  processing: 'Processing photo (stripping location metadata)…',
  ready: 'Photo ready',
  rejected: 'Photo rejected',
};

/**
 * Profile avatar preview + picker matching both Register (76px horizontal) and
 * Edit Profile (92px centered) layouts from docs/designs/auth-profile.html.
 */
export function AvatarPicker({
  variant,
  name,
  previewUrl,
  stage = null,
  error = null,
  disabled = false,
  hasPhoto,
  onSelectFile,
  onRemove,
}: AvatarPickerProps) {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const isBusy =
    stage === 'validating' ||
    stage === 'requesting_ticket' ||
    stage === 'uploading' ||
    stage === 'completing' ||
    stage === 'processing';

  useEffect(() => {
    return () => {
      // Nothing to revoke here; parent owns object URLs if created.
    };
  }, []);

  const triggerPick = () => {
    if (disabled || isBusy) return;
    inputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so re-selecting the same file still fires onChange.
    e.target.value = '';
    if (file) {
      onSelectFile(file);
    }
  };

  const fileInput = (
    <input
      ref={inputRef}
      id={inputId}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      className="sr-only"
      aria-label="Choose profile photo"
      disabled={disabled || isBusy}
      onChange={handleFileChange}
    />
  );

  if (variant === 'register') {
    return (
      <div className="mb-[20px]">
        {fileInput}
        <div className="flex items-center gap-[12px] my-[6px]">
          <div className="relative flex-none">
            <div onClick={triggerPick} className="cursor-pointer">
              <Avatar
                src={previewUrl}
                name={name || 'Traveler'}
                className="!w-[76px] !h-[76px] !text-[28px]"
              />
            </div>
            <button
              type="button"
              onClick={triggerPick}
              disabled={disabled || isBusy}
              aria-label={hasPhoto ? 'Change profile photo' : 'Upload profile photo'}
              className="absolute right-[-2px] bottom-[-2px] w-[28px] h-[28px] rounded-full bg-[var(--pri)] text-[var(--prt)] grid place-items-center shadow-[0_0_0_2px_var(--bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] disabled:opacity-50"
            >
              <Icon name="camera" size="xs" />
            </button>
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-semibold text-[15px] leading-[1.2] tracking-[-0.015em] text-[var(--tx)]">
              Profile photo
            </div>
            <p className="text-[12px] text-[var(--mu)] mt-[2px]">
              Optional. JPEG, PNG or WebP, up to 5 MB.
            </p>
            <div className="flex items-center gap-2 mt-1">
              <button
                type="button"
                onClick={triggerPick}
                disabled={disabled || isBusy}
                className="text-[12.5px] font-medium text-[var(--tx)] underline disabled:opacity-50"
              >
                {hasPhoto ? 'Change photo' : 'Choose photo'}
              </button>
              {hasPhoto && onRemove ? (
                <button
                  type="button"
                  onClick={onRemove}
                  disabled={disabled || isBusy}
                  className="text-[12.5px] font-medium text-[var(--bad)] hover:underline disabled:opacity-50"
                >
                  Remove
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {isBusy && stage ? (
          <Note variant="info" icon="spin" spinning className="mt-2">
            {STAGE_LABELS[stage]}
          </Note>
        ) : null}
        {error ? (
          <Note variant="err" className="mt-2">
            {error}
          </Note>
        ) : null}
      </div>
    );
  }

  return (
    <div className="text-center my-[10px] mb-[20px]">
      {fileInput}
      <div className="relative inline-block mx-auto mb-[10px]">
        <Avatar src={previewUrl} name={name || 'Traveler'} size="lg" />
        <button
          type="button"
          onClick={triggerPick}
          disabled={disabled || isBusy}
          aria-label="Change profile photo"
          className="absolute right-[-2px] bottom-[-2px] w-[32px] h-[32px] rounded-full bg-[var(--pri)] text-[var(--prt)] grid place-items-center shadow-[0_0_0_3px_var(--bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)] disabled:opacity-50"
        >
          <Icon name="camera" size="sm" />
        </button>
      </div>

      <div className="flex items-center justify-center gap-[4px]">
        <TextButton onClick={triggerPick} disabled={disabled || isBusy}>
          Change photo
        </TextButton>
        {hasPhoto && onRemove ? (
          <TextButton tone="danger" onClick={onRemove} disabled={disabled || isBusy}>
            Remove
          </TextButton>
        ) : null}
      </div>

      <p className="text-[12px] text-[var(--mu)]">
        JPEG, PNG or WebP, up to 5 MB. Location details are removed.
      </p>

      {isBusy && stage ? (
        <Note variant="info" icon="spin" spinning className="mt-3 text-left">
          {STAGE_LABELS[stage]}
        </Note>
      ) : null}
      {error ? (
        <Note variant="err" className="mt-3 text-left">
          {error}
        </Note>
      ) : null}
    </div>
  );
}
