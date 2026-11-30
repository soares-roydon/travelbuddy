'use client';

import React, { useEffect, useState } from 'react';
import { SceneIllustration, type SceneName } from '@/components/svg/Icon';

/**
 * Returns true for RFC 2606 `.example` seed placeholder URLs (such as `cdn.travelbuddy.example`)
 * that cannot resolve in local development without seeded object storage.
 */
export function isUnresolvablePlaceholderUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return hostname === 'cdn.travelbuddy.example' || hostname.endsWith('.travelbuddy.example');
  } catch {
    return false;
  }
}

export interface PlaceImageProps {
  src?: string | null;
  alt: string;
  scene: SceneName;
  className?: string;
  fallbackClassName?: string;
}

/**
 * Renders a place photo when available and reachable, falling back seamlessly to the
 * matching docs/designs SVG scenic illustration (`#sc-fort`, `#sc-house`, `#sc-church`,
 * `#sc-beach`) when missing, unresolvable, or when loading fails.
 */
export function PlaceImage({
  src,
  alt,
  scene,
  className = 'w-full h-full object-cover',
  fallbackClassName = '',
}: PlaceImageProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  useEffect(() => {
    setFailedSrc(null);
  }, [src]);

  const trimmed = src?.trim();
  const shouldFallback =
    !trimmed || isUnresolvablePlaceholderUrl(trimmed) || failedSrc === trimmed;

  if (shouldFallback) {
    return <SceneIllustration name={scene} className={fallbackClassName} />;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={trimmed}
      alt={alt}
      onError={() => setFailedSrc(trimmed)}
      className={className}
    />
  );
}
