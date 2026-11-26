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
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--salt)]">
      {/* Top App Bar */}
      <header className="flex items-center gap-1 px-2.5 py-1 min-h-[54px] flex-none bg-[var(--salt)]">
        <IconButton
          label="Close review editor"
          onClick={() => router.push(`/places/${encodeURIComponent(placeId)}`)}
        >
          <Icon name="x" size="md" />
        </IconButton>
        <h1 className="font-[family-name:var(--f-d)] text-[20px] leading-[1.1] font-bold flex-1 truncate">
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

      <div className="flex-1 min-h-0 overflow-y-auto px-5 pb-6">
        {authStatus === 'loading' ? (
          <div className="py-10 text-center text-[14px] text-[var(--ink2)]">
            Checking your session…
          </div>
        ) : authStatus === 'unauthenticated' ? (
          <div className="py-6 space-y-4">
            <Note variant="info">
              Sign in to rate places and share photos with TravelBuddy travellers.
            </Note>
            <div className="flex gap-2.5">
              <Link
                href={`/login?next=${encodeURIComponent(`/places/${placeId}/review`)}`}
                className="flex-1 h-[50px] rounded-[14px] bg-[var(--azul)] text-white font-bold text-[15px] inline-flex items-center justify-center"
              >
                Sign in
              </Link>
              <Link
                href="/register"
                className="flex-1 h-[50px] rounded-[14px] bg-[var(--paper)] text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] font-bold text-[15px] inline-flex items-center justify-center"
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
              <h2 className="font-[family-name:var(--f-d)] text-[16px] font-bold mt-2 mb-2.5">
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
                        className="p-0.5 rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--mango)]"
                      >
                        <Icon
                          name="star"
                          filled
                          className={`w-[38px] h-[38px] transition-colors ${
                            filled ? 'text-[var(--star)]' : 'text-[var(--line)]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
                <span className="font-[family-name:var(--f-d)] text-[16px] font-bold text-[var(--ink)] ml-1.5">
                  {getRatingLabel(rating)}
                </span>
              </div>
            </div>

            {/* Review body */}
            <div>
              <label htmlFor="review-body" className="block font-[family-name:var(--f-d)] text-[16px] font-bold mt-4 mb-2">
                Your review
                <span className="font-[family-name:var(--f-b)] font-medium text-[13px] text-[var(--ink3)] ml-1.5">
                  Optional
                </span>
              </label>
              <textarea
                id="review-body"
                value={body}
                onChange={(e) => setBody(e.target.value)}
                maxLength={MAX_REVIEW_BODY_LEN}
                placeholder="Share helpful tips, best time to visit, or highlights…"
                className="w-full min-h-[128px] rounded-[14px] border-[1.5px] border-[var(--line)] bg-white px-3.5 py-3 text-[15px] leading-[1.45] resize-none focus:outline-none focus:border-[var(--azul)] focus:shadow-[0_0_0_3px_var(--azul-t)]"
              />
              <div className="text-[12px] text-[var(--ink3)] text-right mt-1 tn">
                {body.length} / {MAX_REVIEW_BODY_LEN}
              </div>
            </div>

            {/* Photos */}
            <div>
              <div className="font-[family-name:var(--f-d)] text-[16px] font-bold mb-2.5">
                Photos
                <span className="font-[family-name:var(--f-b)] font-medium text-[13px] text-[var(--ink3)] ml-1.5 tn">
                  {totalPhotoCount} of {MAX_REVIEW_PHOTOS}
                </span>
              </div>

              <div className="flex flex-wrap gap-2.5">
                {keptExistingPhotos.map((photo) => (
                  <div
                    key={photo.id}
                    className="w-[72px] h-[72px] rounded-xl overflow-hidden relative flex-none bg-white border border-[var(--line)]"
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
                      className="absolute top-1 right-1 w-6 h-6 rounded-full bg-[#14213D]/75 text-white grid place-items-center"
                    >
                      <Icon name="x" size="xs" />
                    </button>
                  </div>
                ))}

                {newUploads.map((item) => {
                  const thumbSrc = item.photo?.urls.thumb ?? item.previewUrl;
                  const isBusy = item.stage !== 'ready' && item.stage !== 'failed';
                  return (
                    <div
                      key={item.localId}
                      className={`w-[72px] h-[72px] rounded-xl overflow-hidden relative flex-none bg-white border ${
                        item.stage === 'failed' ? 'border-[var(--lat)]' : 'border-[var(--line)]'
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
                        <div className="w-full h-full bg-[var(--azul-t)]" />
                      )}

                      {isBusy ? (
                        <div className="absolute inset-0 bg-[#14213D]/55 text-white text-[10px] font-bold flex flex-col items-center justify-center p-1 text-center">
                          <Icon name="spin" size="xs" className="tb-spin mb-0.5" />
                          <span>{item.stage === 'processing' ? 'Checking' : 'Uploading'}</span>
                        </div>
                      ) : null}

                      {item.stage === 'failed' ? (
                        <div className="absolute inset-0 bg-[var(--lat-t)]/90 text-[var(--lat)] text-[10px] font-bold grid place-items-center p-1 text-center">
                          Rejected
                        </div>
                      ) : null}

                      <button
                        type="button"
                        aria-label="Remove uploaded photo"
                        onClick={() => handleRemoveNewUpload(item.localId)}
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-[#14213D]/75 text-white grid place-items-center"
                      >
                        <Icon name="x" size="xs" />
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
                      className="w-[72px] h-[72px] rounded-xl border-[1.5px] border-dashed border-[var(--azul-m)] text-[var(--azul)] font-semibold text-[11.5px] flex flex-col items-center justify-center gap-0.5 bg-white/60 hover:bg-[var(--azul-t)]/40"
                    >
                      <Icon name="camera" size="md" />
                      <span>Add</span>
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
        <footer className="flex-none px-5 pt-3 pb-[max(20px,env(safe-area-inset-bottom))] bg-white border-t border-[var(--line)]">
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
