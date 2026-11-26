import React from 'react';

export type AvatarSize = 'sm' | 'md' | 'lg';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  sm: 'w-[32px] h-[32px] text-[12.5px]',
  md: 'w-[40px] h-[40px] text-[15px]',
  lg: 'w-[92px] h-[92px] text-[34px]',
};

const TONE_CLASSES = [
  'bg-[var(--azul)] text-white',
  'bg-[var(--palm)] text-white',
  'bg-[var(--lat)] text-white',
  'bg-[var(--mango)] text-[#2B1D00]',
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
  const initial = (name.trim().charAt(0) || '?').toUpperCase();
  const tone = pickTone(name);

  return (
    <div
      className={`rounded-full grid place-items-center font-[family-name:var(--f-d)] font-bold flex-none overflow-hidden ${
        SIZE_CLASSES[size]
      } ${src ? 'bg-[var(--azul-t)]' : tone} ${className}`.trim()}
    >
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name} className="w-full h-full object-cover" />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </div>
  );
}
