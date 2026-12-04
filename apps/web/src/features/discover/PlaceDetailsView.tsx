'use client';

import type { Photo, Place, Review } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Avatar } from '@/components/ui/Avatar';
import { Button, IconButton } from '@/components/ui/Button';
import { Note } from '@/components/ui/Note';
import { PlaceImage } from '@/components/ui/PlaceImage';
import { RatingComparison, StarRating } from '@/components/ui/RatingBadge';
import { ReasonBadge } from '@/components/ui/ReasonBadge';
import { useToast } from '@/components/ui/Toast';
import { api, isApiError } from '@/lib/api';
import { ReportReviewSheet } from '@/features/reviews/ReportReviewSheet';
import { AddToTripSheet } from './AddToTripSheet';
import { PhotoLightbox } from './PhotoLightbox';
import {
  formatApiError,
  formatOpeningHours,
  formatRelativeDate,
  pickPlaceScene,
} from './utils';

type ReviewSort = 'recent' | 'rating_desc' | 'rating_asc';

const SORT_LABELS: ReadonlyArray<{ value: ReviewSort; label: string }> = [
  { value: 'recent', label: 'Recent' },
  { value: 'rating_desc', label: 'Highest' },
  { value: 'rating_asc', label: 'Lowest' },
];

export interface PlaceDetailsViewProps {
  placeId: string;
}

/**
 * Place Details screen (/places/[placeId]) matching docs/designs/discover.html:
 * - Hero image + Back & Bookmark FABs
 * - Categories, interests & group tags
 * - Separate TravelBuddy vs External rating cards (FR-094, BR-016, AC-018)
 * - Opening hours & address
 * - Paginated traveller photos + lightbox (FR-089)
 * - Sorted, cursor-paginated reviews with author identity (FR-088, FR-106),
 *   Edit/Delete for own review (FR-090, FR-091, FR-095), Report for others (OI-010)
 * - Sticky footer: Review / Edit review + Add to trip (FR-045)
 */
export function PlaceDetailsView({ placeId }: PlaceDetailsViewProps) {
  const router = useRouter();
  const { showToast } = useToast();

  const [place, setPlace] = useState<Place | null>(null);
  const [loadingPlace, setLoadingPlace] = useState(true);
  const [placeNotFound, setPlaceNotFound] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [showFullHours, setShowFullHours] = useState(false);

  // Photos gallery + lightbox
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photosCursor, setPhotosCursor] = useState<string | null>(null);
  const [loadingPhotosMore, setLoadingPhotosMore] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  // Reviews
  const [sort, setSort] = useState<ReviewSort>('recent');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewsCursor, setReviewsCursor] = useState<string | null>(null);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [loadingReviewsMore, setLoadingReviewsMore] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);

  // Action sheets & dialogs
  const [addToTripOpen, setAddToTripOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<Review | null>(null);

  const loadPlace = useCallback(async () => {
    setLoadingPlace(true);
    setPlaceError(null);
    setPlaceNotFound(false);

    try {
      const data = await api.places.getById(placeId);
      setPlace(data);
      setPhotos(data.photos);
    } catch (err) {
      if (isApiError(err) && err.code === 'not_found') {
        setPlaceNotFound(true);
      } else {
        setPlaceError(formatApiError(err, 'Could not load place details.'));
      }
    } finally {
      setLoadingPlace(false);
    }
  }, [placeId]);

  const loadPhotosPage = useCallback(
    async (cursor?: string) => {
      if (cursor) setLoadingPhotosMore(true);
      try {
        const page = await api.places.listPhotos(placeId, { limit: 12, cursor });
        setPhotos((prev) => {
          if (!cursor) return page.items;
          const seen = new Set(prev.map((p) => p.id));
          return [...prev, ...page.items.filter((p) => !seen.has(p.id))];
        });
        setPhotosCursor(page.nextCursor);
      } catch {
        // Non-blocking: initial place.photos remain visible
      } finally {
        setLoadingPhotosMore(false);
      }
    },
    [placeId],
  );

  const loadReviews = useCallback(
    async (nextSort: ReviewSort, cursor?: string) => {
      if (cursor) {
        setLoadingReviewsMore(true);
      } else {
        setLoadingReviews(true);
      }
      setReviewsError(null);

      try {
        const page = await api.places.listReviews(placeId, {
          sort: nextSort,
          limit: 10,
          cursor,
        });
        setReviews((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setReviewsCursor(page.nextCursor);
      } catch (err) {
        setReviewsError(formatApiError(err, 'Could not load reviews.'));
      } finally {
        setLoadingReviews(false);
        setLoadingReviewsMore(false);
      }
    },
    [placeId],
  );

  useEffect(() => {
    void loadPlace();
    void loadPhotosPage();
  }, [loadPlace, loadPhotosPage]);

  useEffect(() => {
    void loadReviews(sort);
  }, [sort, loadReviews]);

  const handleShare = async () => {
    if (!place) return;
    const url = typeof window !== 'undefined' ? window.location.href : '';
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: place.name, url });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard && url) {
        await navigator.clipboard.writeText(url);
        showToast({ tone: 'ok', icon: 'check', message: 'Place link copied.' });
      }
    } catch {
      // Ignore cancelled share sheet
    }
  };

  const myReview = useMemo(() => reviews.find((r) => r.isMine) ?? null, [reviews]);
  const otherReviews = useMemo(() => reviews.filter((r) => !r.isMine), [reviews]);

  const uniqueGroups = useMemo(() => {
    if (!place) return [];
    const seen = new Set<string>();
    const groups: Array<{ id: string; name: string }> = [];
    for (const cat of place.categories) {
      if (!seen.has(cat.groupId)) {
        seen.add(cat.groupId);
        groups.push({ id: cat.groupId, name: cat.groupName });
      }
    }
    return groups;
  }, [place]);

  const placeTags = useMemo(() => {
    if (!place) return [];
    const seen = new Set<string>();
    const tags: Array<{ key: string; label: string }> = [];
    for (const cat of place.categories) {
      const norm = cat.name.trim().toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        tags.push({ key: `cat-${cat.id}`, label: cat.name });
      }
    }
    for (const interest of place.interests) {
      const norm = interest.name.trim().toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        tags.push({ key: `int-${interest.id}`, label: interest.name });
      }
    }
    return tags;
  }, [place]);

  const hours = useMemo(
    () => formatOpeningHours(place?.openingHours ?? null),
    [place?.openingHours],
  );

  if (loadingPlace) {
    return (
      <div className="flex-1 flex flex-col bg-[var(--bg)]" aria-label="Loading place details">
        <div className="h-[230px] bg-[var(--bg2)] animate-pulse" />
        <div className="p-5 space-y-4">
          <div className="h-7 w-2/3 rounded-lg bg-[var(--bg2)] animate-pulse" />
          <div className="h-4 w-1/3 rounded bg-[var(--bg2)] animate-pulse" />
          <div className="grid grid-cols-2 gap-2">
            <div className="h-24 rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
            <div className="h-24 rounded-[var(--r)] bg-[var(--bg2)] animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (placeNotFound) {
    return (
      <div className="flex-1 flex flex-col justify-center items-center p-6 text-center space-y-4 bg-[var(--bg)]">
        <Note variant="warn">
          This place could not be found or is no longer active in TravelBuddy.
        </Note>
        <Link
          href="/explore"
          className="h-[40px] px-5 rounded-[8px] bg-[var(--pri)] text-[var(--prt)] font-medium text-[13px] inline-flex items-center justify-center"
        >
          Back to Explore
        </Link>
      </div>
    );
  }

  if (placeError || !place) {
    return (
      <div className="flex-1 flex flex-col justify-center p-6 space-y-4 bg-[var(--bg)]">
        <Note variant="err">{placeError ?? 'Could not load place details.'}</Note>
        <div className="flex gap-2">
          <Button variant="alt" onClick={() => router.push('/explore')}>
            Back to Explore
          </Button>
          <Button onClick={() => void loadPlace()}>Retry</Button>
        </div>
      </div>
    );
  }

  const heroImageUrl = photos[0]?.urls.large ?? place.thumbnailUrl;
  const reviewHref = myReview
    ? `/places/${encodeURIComponent(place.id)}/review?reviewId=${encodeURIComponent(myReview.id)}`
    : `/places/${encodeURIComponent(place.id)}/review`;

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden pb-4">
        {/* Hero image with Back, Share & Save FABs matching docs/designs/travelbuddy-redesign.html */}
        <div className="relative h-[248px] bg-[var(--sub)] overflow-hidden">
          <PlaceImage
            src={heroImageUrl}
            alt={place.name}
            scene={pickPlaceScene(place)}
          />
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: 'linear-gradient(#0b142066, transparent 42%, #0b142055)',
            }}
            aria-hidden="true"
          />
          <IconButton
            variant="fab"
            label="Back"
            onClick={() => {
              if (typeof window !== 'undefined' && window.history.length > 1) {
                router.back();
              } else {
                router.push('/explore');
              }
            }}
            className="absolute top-3.5 left-4 z-10 !w-[38px] !h-[38px] !rounded-[11px]"
          >
            <Icon name="back" size="sm" />
          </IconButton>
          <div className="absolute top-3.5 right-4 z-10 flex items-center gap-2">
            <IconButton
              variant="fab"
              label={`Share ${place.name}`}
              onClick={() => void handleShare()}
              className="!w-[38px] !h-[38px] !rounded-[11px]"
            >
              <Icon name="share" size="sm" />
            </IconButton>
            <IconButton
              variant="fab"
              label={`Add ${place.name} to trip`}
              onClick={() => setAddToTripOpen(true)}
              className="!w-[38px] !h-[38px] !rounded-[11px]"
            >
              <Icon name="bookmark" size="sm" />
            </IconButton>
          </div>
        </div>

        {/* Overlapping Rounded Sheet Body */}
        <div className="px-5 pt-5 -mt-[24px] relative z-[3] bg-[var(--bg)] rounded-t-[24px]">
          <div className="flex flex-wrap gap-1.5 mb-2">
            {placeTags.map((tag) => (
              <span
                key={tag.key}
                className="inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-[3px] rounded-full bg-[var(--sub)] border border-[var(--line)] text-[var(--mu)] whitespace-nowrap"
              >
                {tag.label}
              </span>
            ))}
            {uniqueGroups.map((group) => (
              <ReasonBadge
                key={`grp-${group.id}`}
                label={`Group: ${group.name}`}
                kind="group_only"
              />
            ))}
          </div>

          <h1 className="text-[24px] leading-[1.18] font-bold tracking-[-0.02em] text-[var(--tx)]">
            {place.name}
          </h1>
          <p className="text-[13px] text-[var(--mu)] mt-1">
            {place.locality ? `${place.locality}, Goa` : 'Goa'}
          </p>

          {place.description ? (
            <p className="mt-3 text-[14px] leading-[1.55] text-[var(--mu)]">
              {place.description}
            </p>
          ) : null}

          {/* Hours & Address Card (.card) */}
          <div className="mt-4 border border-[var(--line)] rounded-[var(--r)] bg-[var(--surf)] divide-y divide-[var(--line)]">
            <div className="px-3.5 py-3">
              <div className="flex items-center justify-between gap-2 text-[13.5px]">
                <span className="inline-flex items-center gap-2.5 text-[var(--tx)]">
                  <Icon name="clock" size="sm" className="text-[var(--mu)]" />
                  <span className={hours.isOpen ? 'text-[var(--ok)] font-semibold' : ''}>
                    {hours.statusLabel || hours.todayText}
                  </span>
                </span>
                {hours.weekLines.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowFullHours((prev) => !prev)}
                    className="text-[12px] font-semibold text-[var(--pri)]"
                  >
                    {showFullHours ? 'Hide week' : 'All hours'}
                  </button>
                ) : null}
              </div>
              {showFullHours && hours.weekLines.length > 0 ? (
                <div className="mt-2.5 pl-7 space-y-1 text-[12px]">
                  {hours.weekLines.map((line) => (
                    <div
                      key={line.dayLabel}
                      className={`flex justify-between gap-4 ${
                        line.isToday ? 'font-semibold text-[var(--tx)]' : 'text-[var(--mu)]'
                      }`}
                    >
                      <span>{line.dayLabel}</span>
                      <span className="tn">{line.hoursText}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            {place.address ? (
              <div className="px-3.5 py-3 flex items-center gap-2.5 text-[13.5px] text-[var(--tx)]">
                <Icon name="pin" size="sm" className="text-[var(--mu)]" />
                <span>{place.address}</span>
              </div>
            ) : null}
          </div>

          <div className="mt-4">
            <RatingComparison
              travelbuddy={place.rating.travelbuddy}
              external={place.rating.external}
            />
          </div>

          {/* Photos (.gal) */}
          <div className="flex items-baseline justify-between mt-6 mb-2.5">
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)]">
              Photos · <span className="tn">{photos.length}</span>
            </h2>
            {photos.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setLightboxIndex(0);
                  setLightboxOpen(true);
                }}
                className="text-[12px] font-semibold text-[var(--pri)]"
              >
                See all
              </button>
            ) : null}
          </div>

          {photos.length === 0 ? (
            <div className="rounded-[var(--r)] border border-dashed border-[var(--line)] bg-[var(--surf)] p-4 text-[13px] text-[var(--mu)]">
              No photos uploaded yet. Add yours when you write a review.
            </div>
          ) : (
            <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-5 px-5 pb-1">
              {photos.map((photo, idx) => (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => {
                    setLightboxIndex(idx);
                    setLightboxOpen(true);
                  }}
                  aria-label={`Open photo ${idx + 1}`}
                  className="w-[132px] h-[88px] rounded-[12px] overflow-hidden flex-none bg-[var(--sub)] border border-[var(--line)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pri)]"
                >
                  <PlaceImage
                    src={photo.urls.thumb}
                    alt={photo.credit ? `Photo by ${photo.credit}` : `${place.name} photo ${idx + 1}`}
                    scene={pickPlaceScene(place)}
                  />
                </button>
              ))}
              {photosCursor ? (
                <button
                  type="button"
                  onClick={() => void loadPhotosPage(photosCursor)}
                  disabled={loadingPhotosMore}
                  className="w-[132px] h-[88px] rounded-[12px] border border-dashed border-[var(--line)] bg-[var(--surf)] text-[var(--mu)] text-[12px] font-medium flex-none grid place-items-center px-2"
                >
                  {loadingPhotosMore ? 'Loading…' : 'More photos'}
                </button>
              ) : null}
            </div>
          )}

          {/* Reviews Section (other travelers' reviews; own reviews live in Profile per user decision) */}
          <div className="flex items-center justify-between gap-2 mt-6 mb-2.5">
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--mu)]">
              Reviews · <span className="tn">{otherReviews.length}</span>
            </h2>
            <div className="flex items-center gap-1" role="group" aria-label="Sort reviews">
              {SORT_LABELS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={sort === option.value}
                  onClick={() => setSort(option.value)}
                  className={`px-2.5 py-1 rounded-[8px] text-[12px] border transition-colors ${
                    sort === option.value
                      ? 'bg-[var(--tx)] text-[var(--bg)] border-[var(--tx)] font-semibold'
                      : 'bg-[var(--surf)] text-[var(--mu)] border-[var(--line)] font-medium'
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {reviewsError ? (
            <Note variant="err" className="my-2">
              <div className="flex items-center justify-between gap-2">
                <span>{reviewsError}</span>
                <button
                  type="button"
                  onClick={() => void loadReviews(sort)}
                  className="font-medium underline shrink-0"
                >
                  Retry
                </button>
              </div>
            </Note>
          ) : null}

          {loadingReviews ? (
            <div className="space-y-3 py-2" aria-label="Loading reviews">
              {[1, 2].map((idx) => (
                <div key={idx} className="py-3 space-y-2 border-t border-[var(--line)]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-full bg-[var(--sub)] animate-pulse" />
                    <div className="h-4 w-32 rounded bg-[var(--sub)] animate-pulse" />
                  </div>
                  <div className="h-10 w-full rounded bg-[var(--sub)] animate-pulse" />
                </div>
              ))}
            </div>
          ) : otherReviews.length === 0 ? (
            <div className="rounded-[var(--r)] bg-[var(--surf)] border border-[var(--line)] p-5 text-center space-y-1 my-2">
              <p className="font-semibold text-[14px] text-[var(--tx)]">
                {myReview ? 'No other reviews yet' : 'No reviews yet'}
              </p>
              <p className="text-[12px] text-[var(--mu)]">
                {myReview
                  ? 'You can manage your own review from your Profile.'
                  : `Visited ${place.name}? Be the first to share.`}
              </p>
            </div>
          ) : (
            <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--surf)] divide-y divide-[var(--line)] px-4">
              {otherReviews.map((review) => (
                <article
                  key={review.id}
                  data-testid={`review-card-${review.id}`}
                  className="py-3.5"
                >
                  <div className="flex items-center gap-2.5">
                    <Avatar
                      src={review.author.avatarUrl}
                      name={review.author.displayName}
                      size="md"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-[14px] text-[var(--tx)]">
                        {review.author.displayName}
                      </div>
                      <div className="text-[12px] text-[var(--mu)] truncate">
                        @{review.author.username} · {formatRelativeDate(review.createdAt)}
                      </div>
                    </div>

                    <IconButton
                      label={`Report review by ${review.author.displayName}`}
                      onClick={() => setReportTarget(review)}
                      className="text-[var(--mu)] hover:text-[var(--bad)]"
                    >
                      <Icon name="flag" size="sm" />
                    </IconButton>
                  </div>

                  <div className="mt-2">
                    <StarRating value={review.rating} />
                  </div>

                  {review.body ? (
                    <p className="mt-1.5 text-[14px] leading-[1.5] text-[var(--tx)] whitespace-pre-line">
                      {review.body}
                    </p>
                  ) : null}

                  {review.photos.length > 0 ? (
                    <div className="flex gap-1.5 mt-2.5 flex-wrap">
                      {review.photos.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            const foundIdx = photos.findIndex((item) => item.id === p.id);
                            if (foundIdx >= 0) {
                              setLightboxIndex(foundIdx);
                            } else {
                              setPhotos((prev) => [p, ...prev]);
                              setLightboxIndex(0);
                            }
                            setLightboxOpen(true);
                          }}
                          aria-label="Open review photo"
                          className="w-[72px] h-[72px] rounded-[8px] overflow-hidden flex-none bg-[var(--sub)] border border-[var(--line)]"
                        >
                          <PlaceImage
                            src={p.urls.thumb}
                            alt="Review photo"
                            scene={pickPlaceScene(place)}
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}
                </article>
              ))}
            </div>
          )}

          {reviewsCursor ? (
            <div className="pt-3">
              <Button
                variant="alt"
                size="sm"
                loading={loadingReviewsMore}
                onClick={() => void loadReviews(sort, reviewsCursor)}
              >
                {loadingReviewsMore ? 'Loading…' : 'Load more reviews'}
              </Button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Sticky Footer Action Bar (.bar) */}
      <footer className="flex-none px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-[var(--surf)] border-t border-[var(--line)] flex gap-2.5">
        <Link
          href={reviewHref}
          className="flex-1 h-[42px] rounded-[10px] bg-[var(--surf)] text-[var(--tx)] border border-[var(--line)] font-semibold text-[14px] inline-flex items-center justify-center gap-1.5 hover:bg-[var(--sub)]"
        >
          <Icon name={myReview ? 'pencil' : 'star'} size="sm" />
          Write a review
        </Link>
        <Button className="flex-1" onClick={() => setAddToTripOpen(true)}>
          <Icon name="plus" size="sm" /> Add to trip
        </Button>
      </footer>

      <PhotoLightbox
        photos={photos}
        activeIndex={lightboxIndex}
        open={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        onSelectIndex={setLightboxIndex}
        fallbackScene={pickPlaceScene(place)}
        hasMore={Boolean(photosCursor)}
        loadingMore={loadingPhotosMore}
        onLoadMore={photosCursor ? () => void loadPhotosPage(photosCursor) : undefined}
      />

      <AddToTripSheet
        open={addToTripOpen}
        onClose={() => setAddToTripOpen(false)}
        placeId={place.id}
        placeName={place.name}
        returnPath={`/places/${encodeURIComponent(place.id)}`}
      />

      <ReportReviewSheet
        open={Boolean(reportTarget)}
        reviewId={reportTarget?.id ?? null}
        authorName={reportTarget?.author.displayName}
        returnPath={`/places/${encodeURIComponent(place.id)}`}
        onClose={() => setReportTarget(null)}
      />
    </div>
  );
}
