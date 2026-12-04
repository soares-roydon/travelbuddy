'use client';

import type { Photo, Place, Review } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { Button, IconButton, TextButton } from '@/components/ui/Button';
import { Note } from '@/components/ui/Note';
import { useToast } from '@/components/ui/Toast';
import { api, isApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { MediaUploadError, type MediaUploadStage, uploadMedia } from '@/lib/media';
import { createIdempotencyKey, formatApiError, getRatingLabel } from '@/features/discover/utils';

const MAX_REVIEW_BODY_LEN = 2000;
const MAX_REVIEW_PHOTOS = 5;

interface PendingUploadItem {
  localId: string;
  previewUrl: string;
  stage: MediaUploadStage | 'failed';
  uploadId?: string;
  photo?: Photo;
  error?: string;
}

export interface ReviewFormViewProps {
  placeId: string;
  initialReviewId?: string;
}

/**
 * Write / Edit Review screen (/places/[placeId]/review) matching docs/designs/discover.html:
 * - 1..5 star selector with descriptor
 * - Optional review text up to 2000 characters (CreateReviewBodySchema)
 * - Up to 5 review photos via presigned upload + /complete + status polling (src/lib/media.ts)
 * - Supports Create (POST + Idempotency-Key), Edit (PATCH), and 409 review_exists transition
 */
export function ReviewFormView({ placeId, initialReviewId }: ReviewFormViewProps) {
  const router = useRouter();
  const { status: authStatus } = useAuth();
  const { showToast } = useToast();

  const [place, setPlace] = useState<Place | null>(null);
  const [loadingPlace, setLoadingPlace] = useState(true);

  const [editingReview, setEditingReview] = useState<Review | null>(null);
  const [rating, setRating] = useState<number>(0);
  const [body, setBody] = useState<string>('');

  // Existing ready photos on an edited review minus user removals
  const [keptExistingPhotos, setKeptExistingPhotos] = useState<Photo[]>([]);
  const [removedPhotoIds, setRemovedPhotoIds] = useState<string[]>([]);
  const [newUploads, setNewUploads] = useState<PendingUploadItem[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const populateFromReview = (review: Review) => {
    setEditingReview(review);
    setRating(review.rating);
    setBody(review.body ?? '');
    setKeptExistingPhotos(review.photos);
    setRemovedPhotoIds([]);
  };

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
      urls.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingPlace(true);

    const loadContext = async () => {
      try {
        const placeData = await api.places.getById(placeId);
        if (!active) return;
        setPlace(placeData);
      } catch (err) {
        if (!active) return;
        setFormError(formatApiError(err, 'Could not load place details.'));
      } finally {
        if (active) setLoadingPlace(false);
      }
    };

    void loadContext();
    return () => {
      active = false;
    };
  }, [placeId]);

  // If authenticated, check whether user already has a review (for edit pre-fill)
  useEffect(() => {
    if (authStatus !== 'authenticated') return;
    let active = true;

    const findExistingReview = async () => {
      try {
        const page = await api.places.listReviews(placeId, { sort: 'recent', limit: 50 });
        if (!active) return;
        const mine =
          (initialReviewId ? page.items.find((r) => r.id === initialReviewId) : undefined) ??
          page.items.find((r) => r.isMine);
        if (mine) {
          populateFromReview(mine);
        }
      } catch {
        // Non-blocking; 409 review_exists on POST also handles discovery
      }
    };

    void findExistingReview();
    return () => {
      active = false;
    };
  }, [authStatus, placeId, initialReviewId]);

  const totalPhotoCount =
    keptExistingPhotos.length + newUploads.filter((item) => item.stage !== 'failed').length;
  const hasUploadingPhotos = newUploads.some(
    (item) =>
      item.stage === 'validating' ||
      item.stage === 'requesting_ticket' ||
      item.stage === 'uploading' ||
      item.stage === 'completing' ||
      item.stage === 'processing',
  );

  const handleFilesSelected = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;

    setFormError(null);
    const availableSlots = MAX_REVIEW_PHOTOS - totalPhotoCount;
    if (availableSlots <= 0) {
      setFormError(`You can attach up to ${MAX_REVIEW_PHOTOS} photos per review.`);
      return;
    }

    const acceptedFiles = files.slice(0, availableSlots);
    if (files.length > availableSlots) {
      setFormError(`Only ${availableSlots} more photo(s) can be added (max ${MAX_REVIEW_PHOTOS}).`);
    }

    await Promise.all(
      acceptedFiles.map(async (file) => {
        const localId = createIdempotencyKey();
        const previewUrl =
          typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : '';
        if (previewUrl) {
          previewUrlsRef.current.add(previewUrl);
        }

        setNewUploads((prev) => [
          ...prev,
          { localId, previewUrl, stage: 'validating' },
        ]);

        try {
          const upload = await uploadMedia(file, {
            purpose: 'review_photo',
            onStage: (stage) => {
              setNewUploads((prev) =>
                prev.map((item) => (item.localId === localId ? { ...item, stage } : item)),
              );
            },
          });

          setNewUploads((prev) =>
            prev.map((item) =>
              item.localId === localId
                ? {
                    ...item,
                    stage: 'ready',
                    uploadId: upload.id,
                    photo: upload.photo ?? undefined,
                  }
                : item,
            ),
          );
        } catch (err) {
          const message =
            err instanceof MediaUploadError
              ? err.message
              : formatApiError(err, 'Photo upload failed.');
          setNewUploads((prev) =>
            prev.map((item) =>
              item.localId === localId ? { ...item, stage: 'failed', error: message } : item,
            ),
          );
          setFormError(message);
        }
      }),
    );
  };

  const handleRemoveExistingPhoto = (photoId: string) => {
    setKeptExistingPhotos((prev) => prev.filter((p) => p.id !== photoId));
    setRemovedPhotoIds((prev) => (prev.includes(photoId) ? prev : [...prev, photoId]));
  };

  const handleRemoveNewUpload = (localId: string) => {
    setNewUploads((prev) => prev.filter((item) => item.localId !== localId));
  };

  const readyNewUploadIds = useMemo(
    () =>
      newUploads
        .filter((item) => item.stage === 'ready' && item.uploadId)
        .map((item) => item.uploadId as string),
    [newUploads],
  );

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (rating < 1 || rating > 5) {
      setFormError('Please select a star rating from 1 to 5.');
      return;
    }
    if (hasUploadingPhotos) {
      setFormError('Please wait for your photos to finish processing.');
      return;
    }
    if (body.length > MAX_REVIEW_BODY_LEN) {
      setFormError(`Review text must be ${MAX_REVIEW_BODY_LEN} characters or fewer.`);
      return;
    }

    setSubmitting(true);
    setFormError(null);

    const trimmedBody = body.trim();

    try {
      if (editingReview) {
        await api.reviews.update(editingReview.id, {
          rating,
          body: trimmedBody.length > 0 ? trimmedBody : null,
          ...(readyNewUploadIds.length > 0 ? { addPhotoUploadIds: readyNewUploadIds } : {}),
          ...(removedPhotoIds.length > 0 ? { removePhotoIds: removedPhotoIds } : {}),
        });
        showToast({
          tone: 'ok',
          icon: 'check',
          message: 'Your review was updated.',
        });
      } else {
        await api.reviews.create(
          placeId,
          {
            rating,
            ...(trimmedBody.length > 0 ? { body: trimmedBody } : {}),
            ...(readyNewUploadIds.length > 0 ? { photoUploadIds: readyNewUploadIds } : {}),
          },
          idempotencyKeyRef.current,
        );
        showToast({
          tone: 'ok',
          icon: 'check',
          message: 'Your review has been posted.',
        });
      }
      router.push(`/places/${encodeURIComponent(placeId)}`);
    } catch (err) {
      if (isApiError(err) && err.code === 'review_exists') {
        // Switch into edit mode if the user already reviewed this place
        try {
          const page = await api.places.listReviews(placeId, { limit: 50 });
          const mine = page.items.find((r) => r.isMine);
          if (mine) {
            setEditingReview(mine);
            setKeptExistingPhotos(mine.photos);
            setRemovedPhotoIds([]);
          }
        } catch {
          // Ignore secondary lookup failure
        }
      }
      setFormError(formatApiError(err, 'Could not save your review.'));
    } finally {
      setSubmitting(false);
    }
  };

  const titleText = editingReview
    ? `Edit review${place ? ` · ${place.name}` : ''}`
    : `Review ${place?.name ?? 'place'}`;
  const submitLabel = editingReview ? 'Save changes' : 'Post review';
  const topActionLabel = editingReview ? 'Save' : 'Post';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-1 px-3 py-1 min-h-[54px] flex-none border-b border-[var(--line)] bg-[var(--surf)]">
        <IconButton
          label="Close review editor"
          onClick={() => router.push(`/places/${encodeURIComponent(placeId)}`)}
        >
          <Icon name="x" size="sm" />
        </IconButton>
        <h1 className="text-[17px] leading-[1.2] font-bold text-[var(--tx)] flex-1 truncate">
          {loadingPlace ? 'Review place' : titleText}
        </h1>
        {authStatus === 'authenticated' ? (
          <TextButton
            disabled={submitting || hasUploadingPhotos || rating === 0}
            onClick={() => void handleSubmit()}
          >
            {topActionLabel}
          </TextButton>
        ) : null}
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-6 pt-3">
        {authStatus === 'loading' ? (
          <div className="py-10 text-center text-[13px] text-[var(--mu)]">
            Checking your session…
          </div>
        ) : authStatus === 'unauthenticated' ? (
          <div className="py-6 space-y-4">
            <Note variant="info">
              Sign in to rate places and share photos with TravelBuddy travellers.
            </Note>
            <div className="flex gap-2">
              <Link
                href={`/login?next=${encodeURIComponent(`/places/${placeId}/review`)}`}
                className="flex-1 h-[40px] rounded-[8px] bg-[var(--pri)] text-[var(--prt)] font-medium text-[13px] inline-flex items-center justify-center"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="flex-1 h-[40px] rounded-[8px] bg-[var(--bg)] text-[var(--tx)] border border-[var(--line)] font-medium text-[13px] inline-flex items-center justify-center"
              >
                Create account
              </Link>
            </div>
          </div>
        ) : (
          <form id="review-form" onSubmit={handleSubmit} className="space-y-4">
            {formError ? <Note variant="err">{formError}</Note> : null}

            {/* Rating stars */}
            <div>
              <h2 className="text-[12px] font-medium text-[var(--mu)] mt-2 mb-2.5">
                Your rating
              </h2>
              <div className="flex items-center gap-2">
                <div role="radiogroup" aria-label="Star rating" className="inline-flex gap-1.5">
                  {[1, 2, 3, 4, 5].map((value) => {
                    const filled = value <= rating;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={rating === value}
                        aria-label={`${value} ${value === 1 ? 'star' : 'stars'}`}
                        onClick={() => setRating(value)}
                        className="p-0.5 rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--tx)]"
                      >
                        <Icon
                          name="star"
                          filled
                          className={`w-[30px] h-[30px] transition-colors ${
                            filled ? 'text-[var(--amb)]' : 'text-[var(--line)]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
                <span className="text-[14px] font-medium text-[var(--tx)] ml-1.5">
                  {getRatingLabel(rating)}
                </span>
              </div>
            </div>

            {/* Review body */}
            <div>
              <label htmlFor="review-body" className="block text-[12px] font-medium text-[var(--mu)] mt-4 mb-2">
                Your review
                <span className="font-normal text-[var(--mu)] ml-1.5">
                  (optional)
                </span>
              </label>
              <textarea
                id="review-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={MAX_REVIEW_BODY_LEN}
                placeholder="What was it like? (optional)"
                className="w-full min-h-[112px] rounded-[12px] border border-[var(--line)] bg-[var(--surf)] px-3.5 py-2.5 text-[14px] leading-[1.5] text-[var(--tx)] resize-none focus:outline-none focus:border-[var(--pri)]"
              />
              <div className="text-[12px] text-[var(--mu)] text-right mt-1 tn">
                {body.length} / {MAX_REVIEW_BODY_LEN}
              </div>
            </div>

            {/* Photos */}
            <div>
              <div className="text-[12px] font-medium text-[var(--mu)] mb-2.5">
                Photos
                <span className="ml-1.5" aria-hidden="true">
                  ·
                </span>{' '}
                <span className="tn">
                  {totalPhotoCount} of {MAX_REVIEW_PHOTOS}
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {keptExistingPhotos.map((photo) => (
                  <div
                    key={photo.id}
                    className="w-[64px] h-[64px] rounded-[8px] overflow-hidden relative flex-none bg-[var(--bg2)] border border-[var(--line)]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.urls.thumb}
                      alt="Attached review photo"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      aria-label="Remove existing photo"
                      onClick={() => handleRemoveExistingPhoto(photo.id)}
                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-[var(--pri)] text-[var(--prt)] grid place-items-center"
                    >
                      <Icon name="x" size="xs" className="!w-[12px] !h-[12px]" />
                    </button>
                  </div>
                ))}

                {newUploads.map((item) => {
                  const thumbSrc = item.photo?.urls.thumb ?? item.previewUrl;
                  const isBusy = item.stage !== 'ready' && item.stage !== 'failed';
                  return (
                    <div
                      key={item.localId}
                      className={`w-[64px] h-[64px] rounded-[8px] overflow-hidden relative flex-none bg-[var(--bg2)] border ${
                        item.stage === 'failed' ? 'border-[var(--bad)]' : 'border-[var(--line)]'
                      }`}
                    >
                      {thumbSrc ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={thumbSrc}
                          alt="Uploaded review photo"
                          className={`w-full h-full object-cover ${isBusy ? 'opacity-50' : ''}`}
                        />
                      ) : (
                        <div className="w-full h-full bg-[var(--bg2)]" />
                      )}

                      {isBusy ? (
                        <div className="absolute inset-0 bg-black/55 text-white text-[10px] font-medium flex flex-col items-center justify-center p-1 text-center">
                          <Icon name="spin" size="xs" className="tb-spin mb-0.5" />
                          <span>{item.stage === 'processing' ? 'Checking' : 'Uploading'}</span>
                        </div>
                      ) : null}

                      {item.stage === 'failed' ? (
                        <div className="absolute inset-0 bg-[var(--bad-t)] text-[var(--bad)] text-[10px] font-medium grid place-items-center p-1 text-center">
                          Rejected
                        </div>
                      ) : null}

                      <button
                        type="button"
                        aria-label="Remove uploaded photo"
                        onClick={() => handleRemoveNewUpload(item.localId)}
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-[var(--pri)] text-[var(--prt)] grid place-items-center"
                      >
                        <Icon name="x" size="xs" className="!w-[12px] !h-[12px]" />
                      </button>
                    </div>
                  );
                })}

                {totalPhotoCount < MAX_REVIEW_PHOTOS ? (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      aria-label="Add review photos"
                      onChange={handleFilesSelected}
                      className="sr-only"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-[64px] h-[64px] rounded-[8px] border border-dashed border-[var(--line)] text-[var(--mu)] text-[11px] flex flex-col items-center justify-center gap-0.5 bg-[var(--bg)] hover:bg-[var(--bg2)]"
                    >
                      <Icon name="plus" size="sm" />
                      <span>Photo</span>
                    </button>
                  </>
                ) : null}
              </div>

              <Note variant="info" className="mt-4">
                JPEG, PNG or WebP, up to 8 MB each. Location details are removed from your photos.
                One review per place, and you can edit it later.
              </Note>
            </div>
          </form>
        )}
      </div>

      {authStatus === 'authenticated' ? (
        <footer className="flex-none px-4 pt-3 pb-[max(14px,env(safe-area-inset-bottom))] bg-[var(--surf)] border-t border-[var(--line)]">
          <Button
            type="submit"
            form="review-form"
            loading={submitting}
            disabled={hasUploadingPhotos || rating === 0}
          >
            {submitting ? 'Saving…' : submitLabel}
          </Button>
        </footer>
      ) : null}
    </div>
  );
}
