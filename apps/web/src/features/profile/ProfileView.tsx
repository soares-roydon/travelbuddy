'use client';

import type { Review } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AzulejoBackdrop, Icon } from '@/components/svg/Icon';
import { Avatar, Button, Note, useToast } from '@/components/ui';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { normalizeApiError } from '@/features/auth/errors';
import { api, type LiveTripSummary } from '@/lib/api';
import { useAuth } from '@/lib/auth';

function formatTripDateRange(startedAt: string, endedAt: string | null): string {
  const start = new Date(startedAt);
  if (Number.isNaN(start.getTime())) return 'Trip';
  const fmtDayMonth = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  if (!endedAt) return fmtDayMonth.format(start);
  const end = new Date(endedAt);
  if (Number.isNaN(end.getTime())) return fmtDayMonth.format(start);

  const sameDay =
    start.getUTCFullYear() === end.getUTCFullYear() &&
    start.getUTCMonth() === end.getUTCMonth() &&
    start.getUTCDate() === end.getUTCDate();
  if (sameDay) return fmtDayMonth.format(start);

  const sameMonth =
    start.getUTCFullYear() === end.getUTCFullYear() &&
    start.getUTCMonth() === end.getUTCMonth();
  if (sameMonth) {
    return `${start.getUTCDate()} to ${fmtDayMonth.format(end)}`;
  }
  return `${fmtDayMonth.format(start)} to ${fmtDayMonth.format(end)}`;
}

function formatReviewDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Authenticated profile view matching docs/designs/auth-profile.html
 * (FR-005, FR-006, FR-007, FR-072, FR-088, FR-091, FR-104..106, BR-019, AC-025).
 */
function ProfileContent() {
  const router = useRouter();
  const { user, logout } = useAuth();
  const { showToast } = useToast();

  const [trips, setTrips] = useState<LiveTripSummary[]>([]);
  const [tripsNextCursor, setTripsNextCursor] = useState<string | null>(null);
  const [tripsLoading, setTripsLoading] = useState(true);
  const [tripsLoadingMore, setTripsLoadingMore] = useState(false);
  const [tripsError, setTripsError] = useState<string | null>(null);
  const [itineraryTitles, setItineraryTitles] = useState<Record<string, string>>({});

  const [reviews, setReviews] = useState<Review[]>([]);
  const [reviewsNextCursor, setReviewsNextCursor] = useState<string | null>(null);
  const [reviewsLoading, setReviewsLoading] = useState(true);
  const [reviewsLoadingMore, setReviewsLoadingMore] = useState(false);
  const [reviewsError, setReviewsError] = useState<string | null>(null);

  const [confirmDeleteReviewId, setConfirmDeleteReviewId] = useState<string | null>(null);
  const [deletingReviewId, setDeletingReviewId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const loadTrips = useCallback(async (signal?: AbortSignal) => {
    setTripsLoading(true);
    setTripsError(null);
    try {
      const [tripsPage, itinsPage] = await Promise.all([
        api.liveTrips.list({ limit: 10 }, signal),
        api.itineraries.list({ limit: 50 }, signal).catch(() => null),
      ]);
      if (signal?.aborted) return;
      setTrips(tripsPage.items);
      setTripsNextCursor(tripsPage.nextCursor);

      if (itinsPage?.items) {
        const titles: Record<string, string> = {};
        for (const itin of itinsPage.items) {
          if (itin.title) {
            titles[itin.id] = itin.title;
          }
        }
        setItineraryTitles(titles);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setTripsError(normalizeApiError(err, 'profile').message);
    } finally {
      if (!signal?.aborted) setTripsLoading(false);
    }
  }, []);

  const loadReviews = useCallback(async (signal?: AbortSignal) => {
    setReviewsLoading(true);
    setReviewsError(null);
    try {
      const page = await api.me.listReviews({ limit: 10 }, signal);
      if (signal?.aborted) return;
      setReviews(page.items);
      setReviewsNextCursor(page.nextCursor);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setReviewsError(normalizeApiError(err, 'profile').message);
    } finally {
      if (!signal?.aborted) setReviewsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadTrips(controller.signal);
    void loadReviews(controller.signal);
    return () => controller.abort();
  }, [loadTrips, loadReviews]);

  const handleLoadMoreTrips = async () => {
    if (!tripsNextCursor || tripsLoadingMore) return;
    setTripsLoadingMore(true);
    try {
      const page = await api.liveTrips.list({ limit: 10, cursor: tripsNextCursor });
      setTrips((prev) => [...prev, ...page.items]);
      setTripsNextCursor(page.nextCursor);
    } catch (err) {
      showToast({ message: normalizeApiError(err, 'profile').message, icon: 'info', tone: 'err' });
    } finally {
      setTripsLoadingMore(false);
    }
  };

  const handleLoadMoreReviews = async () => {
    if (!reviewsNextCursor || reviewsLoadingMore) return;
    setReviewsLoadingMore(true);
    try {
      const page = await api.me.listReviews({ limit: 10, cursor: reviewsNextCursor });
      setReviews((prev) => [...prev, ...page.items]);
      setReviewsNextCursor(page.nextCursor);
    } catch (err) {
      showToast({ message: normalizeApiError(err, 'profile').message, icon: 'info', tone: 'err' });
    } finally {
      setReviewsLoadingMore(false);
    }
  };

  const handleDeleteReview = async (reviewId: string) => {
    if (deletingReviewId) return;
    setDeletingReviewId(reviewId);
    try {
      await api.reviews.remove(reviewId);
      setReviews((prev) => prev.filter((item) => item.id !== reviewId));
      setConfirmDeleteReviewId(null);
      showToast({ message: 'Review deleted.', icon: 'check', tone: 'ok' });
    } catch (err) {
      showToast({ message: normalizeApiError(err, 'profile').message, icon: 'info', tone: 'err' });
    } finally {
      setDeletingReviewId(null);
    }
  };

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await logout();
      router.replace('/login');
    } finally {
      setSigningOut(false);
    }
  };

  const stats = useMemo(() => {
    const visitedTotal = trips.reduce((acc, item) => acc + item.visitedCount, 0);
    return {
      trips: tripsLoading ? '—' : tripsNextCursor ? `${trips.length}+` : String(trips.length),
      visited: tripsLoading
        ? '—'
        : tripsNextCursor
          ? `${visitedTotal}+`
          : String(visitedTotal),
      reviews: reviewsLoading
        ? '—'
        : reviewsNextCursor
          ? `${reviews.length}+`
          : String(reviews.length),
    };
  }, [trips, tripsLoading, tripsNextCursor, reviews.length, reviewsLoading, reviewsNextCursor]);

  if (!user) return null;

  const hasPasswordProvider = user.providers.includes('password');

  return (
    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar">
      <div className="relative h-[120px] flex-none">
        <AzulejoBackdrop className="absolute inset-0" />
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background: 'linear-gradient(to bottom, rgba(245,248,252,0.1), var(--salt) 96%)',
          }}
        />
      </div>

      <div className="px-[20px] -mt-[46px] relative z-[3]">
        <div className="flex items-end gap-[12px]">
          <Avatar
            src={user.avatarUrl}
            name={user.displayName}
            size="lg"
            className="shadow-[0_0_0_4px_var(--salt)]"
          />
          <Link
            href="/profile/edit"
            className="ml-auto inline-flex items-center justify-center gap-[6px] h-[40px] px-[10px] rounded-[12px] bg-[var(--paper)] text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] font-bold text-[13.5px] whitespace-nowrap hover:bg-[var(--azul-t)]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--mango)]"
          >
            <Icon name="pencil" size="xs" />
            Edit profile
          </Link>
        </div>

        <h1 className="text-[27px] leading-[1.08] font-bold tracking-[-0.028em] mt-[12px]">
          {user.displayName}
        </h1>
        <div className="text-[13px] text-[var(--ink2)]">@{user.username}</div>

        <div className="flex items-center gap-[10px] mt-[18px] mb-[4px]">
          <div className="flex-1 text-center py-[12px] px-[6px] rounded-[16px] bg-white shadow-[0_0_0_1px_var(--line)]">
            <b className="block font-[family-name:var(--f-d)] font-bold text-[24px] tracking-[-0.02em] text-[var(--azul-d)] tn">
              {stats.trips}
            </b>
            <small className="text-[12px] text-[var(--ink2)]">Trips</small>
          </div>
          <div className="flex-1 text-center py-[12px] px-[6px] rounded-[16px] bg-white shadow-[0_0_0_1px_var(--line)]">
            <b className="block font-[family-name:var(--f-d)] font-bold text-[24px] tracking-[-0.02em] text-[var(--azul-d)] tn">
              {stats.visited}
            </b>
            <small className="text-[12px] text-[var(--ink2)]">Places visited</small>
          </div>
          <div className="flex-1 text-center py-[12px] px-[6px] rounded-[16px] bg-white shadow-[0_0_0_1px_var(--line)]">
            <b className="block font-[family-name:var(--f-d)] font-bold text-[24px] tracking-[-0.02em] text-[var(--azul-d)] tn">
              {stats.reviews}
            </b>
            <small className="text-[12px] text-[var(--ink2)]">Reviews</small>
          </div>
        </div>

        <h2 className="font-[family-name:var(--f-d)] font-bold text-[16px] mt-[22px] mb-[10px] tracking-[-0.015em]">
          Trip history
        </h2>
        {tripsLoading ? (
          <div className="space-y-2 py-1" aria-busy="true" aria-label="Loading trip history">
            <div className="h-[52px] rounded-xl bg-white/70 animate-pulse" />
            <div className="h-[52px] rounded-xl bg-white/70 animate-pulse" />
          </div>
        ) : tripsError ? (
          <Note variant="err" className="mb-2">
            <div className="flex items-center justify-between gap-2">
              <span>{tripsError}</span>
              <button
                type="button"
                onClick={() => void loadTrips()}
                className="font-bold underline shrink-0"
              >
                Retry
              </button>
            </div>
          </Note>
        ) : trips.length === 0 ? (
          <div className="py-[14px] border-b border-[var(--line)] text-[13.5px] text-[var(--ink2)] flex items-center justify-between gap-3">
            <span>No trips recorded yet.</span>
            <Link href="/plan" className="font-bold text-[var(--azul)] hover:underline shrink-0">
              Plan a trip
            </Link>
          </div>
        ) : (
          <div>
            {trips.map((trip) => {
              const title = itineraryTitles[trip.itineraryId] ?? `Day ${trip.dayNo} trip`;
              const href = trip.status === 'active' ? `/trips/${trip.id}/live` : `/trips/${trip.id}`;
              return (
                <Link
                  key={trip.id}
                  href={href}
                  className="flex items-center justify-between py-[14px] border-b border-[var(--line)] last:border-b-0 text-[15px] hover:bg-white/50 rounded-lg px-1 -mx-1"
                >
                  <span>
                    <b className="font-bold">{title}</b>
                    {trip.status === 'active' ? (
                      <span className="ml-2 inline-block px-2 py-[1px] rounded-md text-[11px] font-bold bg-[var(--mango-t)] text-[var(--mango-d)]">
                        Live
                      </span>
                    ) : null}
                    <div className="text-[12px] text-[var(--ink2)] tn mt-[1px]">
                      {formatTripDateRange(trip.startedAt, trip.endedAt)} · {trip.visitedCount} of{' '}
                      {trip.stopCount} visited
                    </div>
                  </span>
                  <Icon name="next" size="sm" className="text-[var(--ink3)]" />
                </Link>
              );
            })}
            {tripsNextCursor ? (
              <div className="pt-2 pb-1">
                <Button
                  variant="alt"
                  size="sm"
                  loading={tripsLoadingMore}
                  onClick={() => void handleLoadMoreTrips()}
                >
                  {tripsLoadingMore ? 'Loading…' : 'Load more trips'}
                </Button>
              </div>
            ) : null}
          </div>
        )}

        <h2 className="font-[family-name:var(--f-d)] font-bold text-[16px] mt-[22px] mb-[10px] tracking-[-0.015em]">
          Your reviews
        </h2>
        {reviewsLoading ? (
          <div className="space-y-2 py-1" aria-busy="true" aria-label="Loading your reviews">
            <div className="h-[52px] rounded-xl bg-white/70 animate-pulse" />
          </div>
        ) : reviewsError ? (
          <Note variant="err" className="mb-2">
            <div className="flex items-center justify-between gap-2">
              <span>{reviewsError}</span>
              <button
                type="button"
                onClick={() => void loadReviews()}
                className="font-bold underline shrink-0"
              >
                Retry
              </button>
            </div>
          </Note>
        ) : reviews.length === 0 ? (
          <div className="py-[14px] border-b border-[var(--line)] text-[13.5px] text-[var(--ink2)] flex items-center justify-between gap-3">
            <span>You haven&apos;t written any reviews yet.</span>
            <Link href="/explore" className="font-bold text-[var(--azul)] hover:underline shrink-0">
              Explore Goa
            </Link>
          </div>
        ) : (
          <div>
            {reviews.map((review) => {
              const isConfirming = confirmDeleteReviewId === review.id;
              const isDeleting = deletingReviewId === review.id;
              return (
                <div
                  key={review.id}
                  className="py-[14px] border-b border-[var(--line)] last:border-b-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={`/places/${review.placeId}`}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2 text-[15px]"
                    >
                      <span className="min-w-0">
                        <b className="font-bold block truncate">
                          {review.body ? review.body : 'Rated place'}
                        </b>
                        <div className="text-[12px] text-[var(--ink2)] mt-[1px]">
                          {review.rating} {review.rating === 1 ? 'star' : 'stars'} ·{' '}
                          {formatReviewDate(review.createdAt)}
                        </div>
                      </span>
                      <Icon name="next" size="sm" className="text-[var(--ink3)]" />
                    </Link>
                  </div>

                  <div className="flex items-center gap-4 mt-2 text-[12.5px] font-semibold">
                    <Link
                      href={`/places/${review.placeId}/review`}
                      className="text-[var(--azul)] hover:underline"
                    >
                      Edit review
                    </Link>
                    {!isConfirming ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReviewId(review.id)}
                        className="text-[var(--lat)] hover:underline"
                      >
                        Delete review
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-[var(--ink2)]">Delete?</span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteReview(review.id)}
                          className="text-[var(--lat)] font-bold underline disabled:opacity-50"
                        >
                          {isDeleting ? 'Deleting…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteReviewId(null)}
                          className="text-[var(--ink2)] underline disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {reviewsNextCursor ? (
              <div className="pt-2 pb-1">
                <Button
                  variant="alt"
                  size="sm"
                  loading={reviewsLoadingMore}
                  onClick={() => void handleLoadMoreReviews()}
                >
                  {reviewsLoadingMore ? 'Loading…' : 'Load more reviews'}
                </Button>
              </div>
            ) : null}
          </div>
        )}

        <Note variant="info" icon="lock" className="mt-[18px]">
          <b>Your location is never saved.</b> It is used only while a trip is open, and trip
          history keeps visit times, not places you walked.
        </Note>

        <div className="mt-[8px]">
          {hasPasswordProvider ? (
            <Link
              href="/profile/password"
              className="flex items-center justify-between py-[14px] border-b border-[var(--line)] text-[15px] text-[var(--ink)]"
            >
              <span className="flex items-center gap-[12px]">
                <Icon name="lock" size="sm" className="text-[var(--ink2)]" />
                Change password
              </span>
              <Icon name="next" size="sm" className="text-[var(--ink3)]" />
            </Link>
          ) : null}

          <Link
            href="/profile/delete"
            className="flex items-center justify-between py-[14px] border-b border-[var(--line)] text-[15px] text-[var(--lat)]"
          >
            <span className="flex items-center gap-[12px]">
              <Icon name="trash" size="sm" />
              Delete account
            </span>
            <Icon name="next" size="sm" className="text-[var(--ink3)]" />
          </Link>

          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="w-full flex items-center justify-between py-[14px] text-[15px] text-[var(--lat)] disabled:opacity-50"
          >
            <span className="flex items-center gap-[12px]">
              <Icon name="out" size="sm" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </span>
          </button>
        </div>

        <div className="h-[20px]" />
      </div>
    </div>
  );
}

export function ProfileView() {
  return (
    <AuthGuard>
      <ProfileContent />
    </AuthGuard>
  );
}
