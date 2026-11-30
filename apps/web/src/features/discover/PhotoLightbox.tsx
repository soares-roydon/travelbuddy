'use client';

import type { Photo } from '@travelbuddy/contracts';
import React from 'react';
import { Icon, type SceneName } from '@/components/svg/Icon';
import { Button, IconButton } from '@/components/ui/Button';
import { PlaceImage } from '@/components/ui/PlaceImage';

export interface PhotoLightboxProps {
  photos: Photo[];
  activeIndex: number;
  open: boolean;
  onClose: () => void;
  onSelectIndex: (index: number) => void;
  fallbackScene?: SceneName;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}

/**
 * Full-screen photo gallery lightbox supporting next/prev navigation and cursor pagination (FR-089).
 */
export function PhotoLightbox({
  photos,
  activeIndex,
  open,
  onClose,
  onSelectIndex,
  fallbackScene = 'fort',
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}: PhotoLightboxProps) {
  if (!open || photos.length === 0) return null;

  const safeIndex = Math.max(0, Math.min(activeIndex, photos.length - 1));
  const current = photos[safeIndex];
  const hasPrev = safeIndex > 0;
  const hasNext = safeIndex < photos.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Place photo gallery"
      className="fixed inset-0 z-50 bg-black/95 text-white flex flex-col justify-between p-4"
    >
      <div className="flex items-center justify-between gap-2 max-w-[430px] w-full mx-auto">
        <div className="text-[13px] font-semibold text-white/80 tn">
          {safeIndex + 1} of {photos.length}
          {current.source === 'community' ? ' · Traveller photo' : ' · Curated photo'}
        </div>
        <IconButton
          label="Close photo viewer"
          onClick={onClose}
          className="text-white hover:bg-white/10"
        >
          <Icon name="x" size="md" />
        </IconButton>
      </div>

      <div className="flex-1 min-h-0 flex flex-col items-center justify-center max-w-[430px] w-full mx-auto my-3">
        <div className="relative w-full max-h-[65dvh] rounded-2xl overflow-hidden bg-black/40 flex items-center justify-center">
          <PlaceImage
            src={current.urls.large}
            alt={current.credit ? `Photo by ${current.credit}` : `Place photo ${safeIndex + 1}`}
            scene={fallbackScene}
            className="max-h-[65dvh] w-auto max-w-full object-contain"
            fallbackClassName="w-full aspect-[16/10] !h-auto"
          />
        </div>
        {current.credit ? (
          <p className="text-[12px] text-white/75 mt-2">Credit: {current.credit}</p>
        ) : null}
      </div>

      <div className="max-w-[430px] w-full mx-auto space-y-2.5 pb-2">
        <div className="flex items-center justify-between gap-3">
          <Button
            variant="alt"
            size="sm"
            fullWidth={false}
            disabled={!hasPrev}
            onClick={() => onSelectIndex(safeIndex - 1)}
          >
            <Icon name="back" size="xs" /> Previous
          </Button>
          {hasMore && onLoadMore ? (
            <Button
              variant="mango"
              size="sm"
              fullWidth={false}
              loading={loadingMore}
              onClick={onLoadMore}
            >
              {loadingMore ? 'Loading…' : 'Load more'}
            </Button>
          ) : null}
          <Button
            variant="alt"
            size="sm"
            fullWidth={false}
            disabled={!hasNext}
            onClick={() => onSelectIndex(safeIndex + 1)}
          >
            Next <Icon name="next" size="xs" />
          </Button>
        </div>
      </div>
    </div>
  );
}
