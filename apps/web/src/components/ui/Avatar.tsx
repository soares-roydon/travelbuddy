'use client';

import React, { useEffect, useState } from 'react';
import { isUnresolvablePlaceholderUrl } from './PlaceImage';

export type AvatarSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: 'w-[32px] h-[32px] text-[13px]',
  md: 'w-[34px] h-[34px] text-[14px]',
  lg: 'w-[64px] h-[64px] text-[26px]',
};

const TONE_CLASSES = [
  'bg-[#2563eb] text-white',
  'bg-[#9333ea] text-white',
  'bg-[#ea580c] text-white',
  'bg-[#16a34a] text-white',
  'bg-[#0891b2] text-white',
];

function pickTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return TONE_CLASSES[hash % TONE_CLASSES.length] ?? TONE_CLASSES[0];
}

export interface AvatarProps {
  src?: string | null;
  name: string;
  size?: AvatarSize;
  className?: string;
}

/**
 * Circular user avatar with image or deterministic color + initial fallback (.av).
 */
export function Avatar({ src, name, size = 'md', className = '' }: AvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [src]);

  const initial = (name.trim().charAt(0) || '?').toUpperCase();
  const tone = pickTone(name);
  const trimmedSrc = src?.trim();
  const showImage =
    Boolean(trimmedSrc) &&
    !isUnresolvablePlaceholderUrl(trimmedSrc!) &&
    failedSrc !== trimmedSrc;

  return (
    <div
      className={`rounded-full grid place-items-center font-semibold flex-none overflow-hidden ${
        SIZE_CLASSES[size]
      } ${showImage ? 'bg-[var(--bg2)]' : tone} ${className}`.trim()}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={trimmedSrc}
          alt={name}
          onError={() => setFailedSrc(trimmedSrc ?? null)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </div>
  );
}
