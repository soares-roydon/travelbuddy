'use client';

import type { Review } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Avatar, Button, Note, SegmentedControl, useToast } from '@/components/ui';
import { AuthGuard } from '@/features/auth/AuthGuard';
import { normalizeApiError } from '@/features/auth/errors';
import { api, type LiveTripSummary } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { type ThemePreference, useTheme } from '@/lib/theme';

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
  const { theme, setTheme } = useTheme();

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
    <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar bg-[var(--bg)] text-[var(--tx)]">
      <div
        className="relative h-[72px] flex-none"
        style={{ background: 'linear-gradient(135deg,#0891b2,#2563eb 55%,#9333ea)' }}
      />

      <div className="px-[18px] -mt-[32px] relative z-[3]">
        <div className="flex items-end gap-[12px]">
          <Avatar
            src={user.avatarUrl}
            name={user.displayName}
            size="lg"
            className="border-[3px] border-[var(--bg)]"
          />
          <Link
            href="/profile/edit"
            className="ml-auto inline-flex items-center justify-center gap-[6px] h-[34px] px-[12px] rounded-[9px] bg-[var(--bg)] text-[var(--tx)] border border-[var(--line)] font-medium text-[12.5px] whitespace-nowrap hover:bg-[var(--bg2)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tx)]"
          >
            <Icon name="pencil" size="xs" />
            Edit profile
          </Link>
        </div>

        <h1 className="text-[20px] leading-[1.15] font-semibold tracking-[-0.02em] mt-[10px]">
          {user.displayName}
        </h1>
        <div className="text-[13px] text-[var(--mu)]">@{user.username}</div>

        <div className="grid grid-cols-3 gap-[8px] mt-[14px] mb-[4px]">
          <div className="text-center py-[11px] px-[6px] rounded-[var(--r)] bg-[var(--bg)] border border-[var(--line)]">
            <b className="block font-semibold text-[18px] tracking-[-0.02em] text-[var(--tx)] tn">
              {stats.trips}
            </b>
            <small className="text-[11px] text-[var(--mu)]">Trips</small>
          </div>
          <div className="text-center py-[11px] px-[6px] rounded-[var(--r)] bg-[var(--bg)] border border-[var(--line)]">
            <b className="block font-semibold text-[18px] tracking-[-0.02em] text-[var(--tx)] tn">
              {stats.visited}
            </b>
            <small className="text-[11px] text-[var(--mu)]">Places visited</small>
          </div>
          <div className="text-center py-[11px] px-[6px] rounded-[var(--r)] bg-[var(--bg)] border border-[var(--line)]">
            <b className="block font-semibold text-[18px] tracking-[-0.02em] text-[var(--tx)] tn">
              {stats.reviews}
            </b>
            <small className="text-[11px] text-[var(--mu)]">Reviews</small>
          </div>
        </div>

        <div className="mt-[18px]">
          <h2 className="font-semibold text-[13px] mb-[8px] text-[var(--tx)]">
            Appearance
          </h2>
          <SegmentedControl<ThemePreference>
            ariaLabel="Theme mode"
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'auto', label: 'Auto' },
            ]}
          />
        </div>

        <h2 className="font-semibold text-[14px] mt-[20px] mb-[8px] tracking-[-0.01em]">
          Trip history
        </h2>
        {tripsLoading ? (
          <div className="space-y-2 py-1" aria-busy="true" aria-label="Loading trip history">
            <div className="h-[52px] rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
            <div className="h-[52px] rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
          </div>
        ) : tripsError ? (
          <Note variant="err" className="mb-2">
            <div className="flex items-center justify-between gap-2">
              <span>{tripsError}</span>
              <button
                type="button"
                onClick={() => void loadTrips()}
                className="font-semibold underline shrink-0"
              >
                Retry
              </button>
            </div>
          </Note>
        ) : trips.length === 0 ? (
          <div className="px-[14px] py-[12px] rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] text-[13px] text-[var(--mu)] flex items-center justify-between gap-3">
            <span>No trips recorded yet.</span>
            <Link href="/plan" className="font-semibold text-[var(--tx)] underline shrink-0">
              Plan a trip
            </Link>
          </div>
        ) : (
          <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] px-[14px]">
            {trips.map((trip) => {
              const title = itineraryTitles[trip.itineraryId] ?? `Day ${trip.dayNo} trip`;
              const href = trip.status === 'active' ? `/trips/${trip.id}/live` : `/trips/${trip.id}`;
              return (
                <Link
                  key={trip.id}
                  href={href}
                  className="flex items-center justify-between py-[12px] border-b border-[var(--line)] last:border-b-0 text-[14px] hover:opacity-80"
                >
                  <span>
                    <b className="font-semibold text-[var(--tx)]">{title}</b>
                    {trip.status === 'active' ? (
                      <span className="ml-2 inline-block px-2 py-[1px] rounded-full text-[11px] font-medium bg-[color-mix(in_srgb,var(--ok)_12%,var(--bg))] text-[var(--ok)]">
                        Live
                      </span>
                    ) : null}
                    <div className="text-[12px] text-[var(--mu)] tn mt-[1px]">
                      {formatTripDateRange(trip.startedAt, trip.endedAt)} · {trip.visitedCount} of{' '}
                      {trip.stopCount} visited
                    </div>
                  </span>
                  <Icon name="next" size="sm" className="text-[var(--mu)]" />
                </Link>
              );
            })}
            {tripsNextCursor ? (
              <div className="pt-1 pb-3">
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

        <h2 className="font-semibold text-[14px] mt-[20px] mb-[8px] tracking-[-0.01em]">
          Your reviews
        </h2>
        {reviewsLoading ? (
          <div className="space-y-2 py-1" aria-busy="true" aria-label="Loading your reviews">
            <div className="h-[52px] rounded-[var(--r)] bg-[var(--bg2)] border border-[var(--line)] animate-pulse" />
          </div>
        ) : reviewsError ? (
          <Note variant="err" className="mb-2">
            <div className="flex items-center justify-between gap-2">
              <span>{reviewsError}</span>
              <button
                type="button"
                onClick={() => void loadReviews()}
                className="font-semibold underline shrink-0"
              >
                Retry
              </button>
            </div>
          </Note>
        ) : reviews.length === 0 ? (
          <div className="px-[14px] py-[12px] rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] text-[13px] text-[var(--mu)] flex items-center justify-between gap-3">
            <span>You haven&apos;t written any reviews yet.</span>
            <Link href="/explore" className="font-semibold text-[var(--tx)] underline shrink-0">
              Explore Goa
            </Link>
          </div>
        ) : (
          <div className="rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] px-[14px]">
            {reviews.map((review) => {
              const isConfirming = confirmDeleteReviewId === review.id;
              const isDeleting = deletingReviewId === review.id;
              return (
                <div
                  key={review.id}
                  className="py-[12px] border-b border-[var(--line)] last:border-b-0"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Link
                      href={`/places/${review.placeId}`}
                      className="flex-1 min-w-0 flex items-center justify-between gap-2 text-[14px]"
                    >
                      <span className="min-w-0">
                        <b className="font-semibold block truncate text-[var(--tx)]">
                          {review.body ? review.body : 'Rated place'}
                        </b>
                        <div className="text-[12px] text-[var(--mu)] mt-[1px]">
                          {review.rating} {review.rating === 1 ? 'star' : 'stars'} ·{' '}
                          {formatReviewDate(review.createdAt)}
                        </div>
                      </span>
                      <Icon name="next" size="sm" className="text-[var(--mu)]" />
                    </Link>
                  </div>

                  <div className="flex items-center gap-4 mt-2 text-[12px] font-medium">
                    <Link
                      href={`/places/${review.placeId}/review`}
                      className="text-[var(--tx)] underline"
                    >
                      Edit review
                    </Link>
                    {!isConfirming ? (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteReviewId(review.id)}
                        className="text-[var(--bad)] hover:underline"
                      >
                        Delete review
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-2">
                        <span className="text-[var(--mu)]">Delete?</span>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleDeleteReview(review.id)}
                          className="text-[var(--bad)] font-semibold underline disabled:opacity-50"
                        >
                          {isDeleting ? 'Deleting…' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => setConfirmDeleteReviewId(null)}
                          className="text-[var(--mu)] underline disabled:opacity-50"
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
              <div className="pt-1 pb-3">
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

        <div className="mt-[12px] rounded-[var(--r)] border border-[var(--line)] bg-[var(--bg)] px-[14px]">
          {hasPasswordProvider ? (
            <Link
              href="/profile/password"
              className="flex items-center justify-between py-[12px] border-b border-[var(--line)] text-[14px] text-[var(--tx)]"
            >
              <span className="flex items-center gap-[10px]">
                <Icon name="lock" size="sm" className="text-[var(--mu)]" />
                Change password
              </span>
              <Icon name="next" size="sm" className="text-[var(--mu)]" />
            </Link>
          ) : null}

          <Link
            href="/profile/delete"
            className="flex items-center justify-between py-[12px] border-b border-[var(--line)] text-[14px] text-[var(--bad)]"
          >
            <span className="flex items-center gap-[10px]">
              <Icon name="trash" size="sm" />
              Delete account
            </span>
            <Icon name="next" size="sm" className="text-[var(--mu)]" />
          </Link>

          <button
            type="button"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
            className="w-full flex items-center justify-between py-[12px] text-[14px] text-[var(--bad)] disabled:opacity-50"
          >
            <span className="flex items-center gap-[10px]">
              <Icon name="out" size="sm" />
              {signingOut ? 'Signing out…' : 'Sign out'}
            </span>
          </button>
        </div>

        <div className="h-[24px]" />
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
