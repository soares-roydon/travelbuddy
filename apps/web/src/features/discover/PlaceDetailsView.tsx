'use client';

import type { Photo, Place, Review } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon, SceneIllustration } from '@/components/svg/Icon';
import { Avatar } from '@/components/ui/Avatar';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { Button, IconButton } from '@/components/ui/Button';
import { Note } from '@/components/ui/Note';
import { RatingComparison, StarRating } from '@/components/ui/RatingBadge';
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
  const [deleteTarget, setDeleteTarget] = useState<Review | null>(null);
  const [deleting, setDeleting] = useState(false);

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

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.reviews.remove(deleteTarget.id);
      setReviews((prev) => prev.filter((r) => r.id !== deleteTarget.id));
      setDeleteTarget(null);
      showToast({
        tone: 'ok',
        icon: 'check',
        message: 'Your review was deleted.',
      });
      void loadPlace();
      void loadPhotosPage();
    } catch (err) {
      showToast({
        tone: 'err',
        message: formatApiError(err, 'Could not delete review.'),
      });
    } finally {
      setDeleting(false);
    }
  };

  const myReview = useMemo(() => reviews.find((r) => r.isMine) ?? null, [reviews]);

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

  const hours = useMemo(
    () => formatOpeningHours(place?.openingHours ?? null),
    [place?.openingHours],
  );

  if (loadingPlace) {
    return (
      <div className="flex-1 flex flex-col bg-[var(--salt)]" aria-label="Loading place details">
        <div className="h-[250px] bg-[var(--azul-t)] animate-pulse" />
        <div className="p-5 space-y-4">
          <div className="h-8 w-2/3 rounded-xl bg-white animate-pulse" />
          <div className="h-4 w-1/3 rounded-lg bg-white animate-pulse" />
          <div className="grid grid-cols-2 gap-2.5">
            <div className="h-28 rounded-2xl bg-white animate-pulse" />
            <div className="h-28 rounded-2xl bg-white animate-pulse" />
          </div>
        </div>
      </div>
    );
  }

  if (placeNotFound) {
    return (
      <div className="flex-1 flex flex-col justify-center items-center p-6 text-center space-y-4">
        <Note variant="warn">
          This place could not be found or is no longer active in TravelBuddy.
        </Note>
        <Link
          href="/explore"
          className="h-[50px] px-6 rounded-[14px] bg-[var(--azul)] text-white font-bold inline-flex items-center justify-center"
        >
          Back to Explore
        </Link>
      </div>
    );
  }

  if (placeError || !place) {
    return (
      <div className="flex-1 flex flex-col justify-center p-6 space-y-4">
        <Note variant="err">{placeError ?? 'Could not load place details.'}</Note>
        <div className="flex gap-2.5">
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
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
      <div className="flex-1 min-h-0 overflow-y-auto pb-4">
        {/* Hero image with back & bookmark FABs */}
        <div className="relative h-[250px] bg-[var(--azul-t)] overflow-hidden">
          {heroImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={heroImageUrl}
              alt={place.name}
              className="w-full h-full object-cover"
            />
          ) : (
            <SceneIllustration name={pickPlaceScene(place)} />
          )}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[120px] bg-gradient-to-b from-transparent to-[var(--salt)]"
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
            className="absolute top-3 left-3 z-10"
          >
            <Icon name="back" size="md" />
          </IconButton>
          <IconButton
            variant="fab"
            label={`Add ${place.name} to trip`}
            onClick={() => setAddToTripOpen(true)}
            className="absolute top-3 right-3 z-10"
          >
            <Icon name="bookmark" size="md" />
          </IconButton>
        </div>

        {/* Place Header, Tags & Ratings */}
        <div className="px-5 -mt-2 relative z-[3]">
          <h1 className="font-[family-name:var(--f-d)] text-[27px] leading-[1.08] font-bold tracking-[-0.028em] text-[var(--ink)]">
            {place.name}
          </h1>
          <p className="text-[13px] text-[var(--ink2)] mt-1 mb-2.5">
            {place.locality ? `${place.locality}, Goa` : 'Goa'}
          </p>

          <div className="flex flex-wrap gap-2 mb-4">
            {place.categories.map((cat) => (
              <span
                key={`cat-${cat.id}`}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--azul-t)] text-[var(--azul-d)] leading-[1.2]"
              >
                <span className="w-2 h-2 rounded-[2.5px] bg-[var(--azul)]" aria-hidden="true" />
                {cat.name}
              </span>
            ))}
            {place.interests.map((interest) => (
              <span
                key={`int-${interest.id}`}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-lg bg-[var(--azul-t)] text-[var(--azul-d)] leading-[1.2]"
              >
                <span className="w-2 h-2 rounded-[2.5px] bg-[var(--azul)]" aria-hidden="true" />
                {interest.name}
              </span>
            ))}
            {uniqueGroups.map((group) => (
              <span
                key={`grp-${group.id}`}
                className="inline-flex items-center gap-1.5 text-[12px] font-semibold px-2.5 py-1 rounded-lg text-[var(--ink2)] shadow-[inset_0_0_0_1px_var(--line)] leading-[1.2]"
              >
                <span
                  className="w-2 h-2 rounded-[2.5px] shadow-[inset_0_0_0_1.5px_var(--ink3)]"
                  aria-hidden="true"
                />
                Group: {group.name}
              </span>
            ))}
          </div>

          <RatingComparison
            travelbuddy={place.rating.travelbuddy}
            external={place.rating.external}
          />

          {place.description ? (
            <p className="mt-4 text-[14.5px] leading-[1.5] text-[var(--ink)]">
              {place.description}
            </p>
          ) : null}

          {/* Hours & Address */}
          <div className="mt-3 divide-y divide-[var(--line)]">
            <div className="py-3.5">
              <div className="flex items-center justify-between gap-2 text-[14.5px]">
                <span className="inline-flex items-center gap-2.5 text-[var(--ink)]">
                  <Icon name="clock" size="sm" className="text-[var(--ink3)]" />
                  <span>{hours.todayText}</span>
                </span>
                {hours.weekLines.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowFullHours((prev) => !prev)}
                    className="text-[12.5px] font-bold text-[var(--azul)]"
                  >
                    {showFullHours ? 'Hide week' : 'All hours'}
                  </button>
                ) : null}
              </div>
              {showFullHours && hours.weekLines.length > 0 ? (
                <div className="mt-2.5 pl-7 space-y-1 text-[12.5px]">
                  {hours.weekLines.map((line) => (
                    <div
                      key={line.dayLabel}
                      className={`flex justify-between gap-4 ${
                        line.isToday ? 'font-bold text-[var(--azul-d)]' : 'text-[var(--ink2)]'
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
              <div className="py-3.5 flex items-center gap-2.5 text-[14.5px] text-[var(--ink)]">
                <Icon name="pin" size="sm" className="text-[var(--ink3)]" />
                <span>{place.address}</span>
              </div>
            ) : null}
          </div>

          {/* Traveller & Place Photos */}
          <div className="flex items-baseline justify-between mt-5 mb-2.5">
            <h2 className="font-[family-name:var(--f-d)] text-[16px] font-bold tracking-[-0.015em]">
              Traveller photos
              <span className="font-[family-name:var(--f-b)] font-medium text-[13px] text-[var(--ink3)] ml-1.5 tn">
                {photos.length}
              </span>
            </h2>
            {photos.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setLightboxIndex(0);
                  setLightboxOpen(true);
                }}
                className="text-[13px] font-bold text-[var(--azul)]"
              >
                See all
              </button>
            ) : null}
          </div>

          {photos.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[var(--line)] bg-white/60 p-4 text-[13px] text-[var(--ink2)]">
              No photos uploaded yet. Add yours when you write a review.
            </div>
          ) : (
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {photos.map((photo, idx) => (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => {
                    setLightboxIndex(idx);
                    setLightboxOpen(true);
                  }}
                  aria-label={`Open photo ${idx + 1}`}
                  className="w-[104px] h-[84px] rounded-xl overflow-hidden flex-none bg-white shadow-[0_0_0_1px_var(--line)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.urls.thumb}
                    alt={photo.credit ? `Photo by ${photo.credit}` : `${place.name} photo ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                </button>
              ))}
              {photosCursor ? (
                <button
                  type="button"
                  onClick={() => void loadPhotosPage(photosCursor)}
                  disabled={loadingPhotosMore}
                  className="w-[104px] h-[84px] rounded-xl border-[1.5px] border-dashed border-[var(--azul-m)] text-[var(--azul)] text-[12px] font-bold flex-none grid place-items-center px-2"
                >
                  {loadingPhotosMore ? 'Loading…' : 'More photos'}
                </button>
              ) : null}
            </div>
          )}

          {/* Reviews Section */}
          <div className="flex items-center justify-between gap-2 mt-6 mb-2">
            <h2 className="font-[family-name:var(--f-d)] text-[16px] font-bold tracking-[-0.015em]">
              Reviews
            </h2>
            <div className="flex items-center gap-1" role="group" aria-label="Sort reviews">
              {SORT_LABELS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={sort === option.value}
                  onClick={() => setSort(option.value)}
                  className={`px-2.5 py-1 rounded-lg text-[12px] font-semibold transition-colors ${
                    sort === option.value
                      ? 'bg-[var(--azul)] text-white'
                      : 'bg-white text-[var(--ink2)] shadow-[inset_0_0_0_1px_var(--line)]'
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
                  className="font-bold underline shrink-0"
                >
                  Retry
                </button>
              </div>
            </Note>
          ) : null}

          {loadingReviews ? (
            <div className="space-y-3 py-2" aria-label="Loading reviews">
              {[1, 2].map((idx) => (
                <div key={idx} className="py-3 space-y-2 border-b border-[var(--line)]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-full bg-white animate-pulse" />
                    <div className="h-4 w-32 rounded bg-white animate-pulse" />
                  </div>
                  <div className="h-12 w-full rounded bg-white animate-pulse" />
                </div>
              ))}
            </div>
          ) : reviews.length === 0 ? (
            <div className="rounded-2xl bg-white border border-[var(--line)] p-4 text-center space-y-2 my-2">
              <p className="text-[14px] text-[var(--ink2)]">
                No TravelBuddy reviews yet. Be the first to share tips for fellow travellers.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--line)]">
              {reviews.map((review) => (
                <article key={review.id} data-testid={`review-card-${review.id}`} className="py-3.5">
                  <div className="flex items-center gap-2.5">
                    <Avatar
                      src={review.author.avatarUrl}
                      name={review.author.displayName}
                      size="md"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="font-bold text-[14.5px] text-[var(--ink)] flex items-center gap-1.5 flex-wrap">
                        <span>{review.author.displayName}</span>
                        {review.isMine ? (
                          <span className="text-[11.5px] font-bold px-2 py-0.5 rounded-[9px] bg-[var(--azul-t)] text-[var(--azul-d)]">
                            You
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[12.5px] text-[var(--ink2)] truncate">
                        @{review.author.username} · {formatRelativeDate(review.createdAt)}
                      </div>
                    </div>

                    {!review.isMine ? (
                      <IconButton
                        label={`Report review by ${review.author.displayName}`}
                        onClick={() => setReportTarget(review)}
                        className="text-[var(--ink3)] hover:text-[var(--lat)]"
                      >
                        <Icon name="flag" size="sm" />
                      </IconButton>
                    ) : null}
                  </div>

                  <div className="mt-2">
                    <StarRating value={review.rating} />
                  </div>

                  {review.body ? (
                    <p className="mt-2 text-[14.5px] leading-[1.45] text-[var(--ink)] whitespace-pre-line">
                      {review.body}
                    </p>
                  ) : null}

                  {review.photos.length > 0 ? (
                    <div className="flex gap-2 mt-2.5 overflow-x-auto no-scrollbar">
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
                          className="w-16 h-16 rounded-xl overflow-hidden flex-none bg-white border border-[var(--line)]"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={p.urls.thumb}
                            alt="Review photo"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  ) : null}

                  {review.isMine ? (
                    <div className="flex gap-2.5 mt-2.5">
                      <Link
                        href={`/places/${encodeURIComponent(place.id)}/review?reviewId=${encodeURIComponent(review.id)}`}
                        className="h-[40px] rounded-[12px] px-3 text-[13.5px] font-bold bg-[var(--paper)] text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] inline-flex items-center justify-center gap-1.5"
                      >
                        <Icon name="pencil" size="xs" /> Edit
                      </Link>
                      <Button
                        variant="danger"
                        size="sm"
                        fullWidth={false}
                        onClick={() => setDeleteTarget(review)}
                      >
                        <Icon name="trash" size="xs" /> Delete
                      </Button>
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

      {/* Sticky Footer Action Bar */}
      <footer className="flex-none px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))] bg-white border-t border-[var(--line)] flex gap-2.5">
        <Link
          href={reviewHref}
          className="flex-1 h-[50px] rounded-[14px] bg-[var(--paper)] text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] font-bold text-[15.5px] inline-flex items-center justify-center gap-2 hover:bg-[var(--azul-t)]/40"
        >
          <Icon name={myReview ? 'pencil' : 'star'} size="sm" />
          {myReview ? 'Edit review' : 'Review'}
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

      {/* Delete review confirmation sheet */}
      <BottomSheet
        mode="modal"
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        ariaLabel="Delete review confirmation"
        header={
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-[family-name:var(--f-d)] text-[20px] font-bold">
              Delete your review?
            </h2>
            <IconButton
              label="Cancel delete"
              onClick={() => {
                if (!deleting) setDeleteTarget(null);
              }}
            >
              <Icon name="x" size="md" />
            </IconButton>
          </div>
        }
      >
        <div className="pb-4 space-y-4">
          <p className="text-[14px] text-[var(--ink2)]">
            This will permanently remove your rating, review text, and attached photos for{' '}
            <strong className="text-[var(--ink)]">{place.name}</strong>.
          </p>
          <div className="flex gap-2.5">
            <Button variant="alt" disabled={deleting} onClick={() => setDeleteTarget(null)}>
              Keep review
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void handleConfirmDelete()}>
              {deleting ? 'Deleting…' : 'Delete review'}
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
