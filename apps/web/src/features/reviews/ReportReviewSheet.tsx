'use client';

import Link from 'next/link';
import React, { useEffect, useState } from 'react';
import { Icon } from '@/components/svg/Icon';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { Button, IconButton } from '@/components/ui/Button';
import { Note } from '@/components/ui/Note';
import { useToast } from '@/components/ui/Toast';
import { api, type ReportReason } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatApiError } from '@/features/discover/utils';

const REPORT_REASONS: ReadonlyArray<{ value: ReportReason; label: string; hint: string }> = [
  { value: 'spam', label: 'Spam or promotional', hint: 'Ads, links, or irrelevant content' },
  { value: 'abusive', label: 'Abusive or hateful', hint: 'Harassment, slurs, or threats' },
  {
    value: 'inappropriate_photo',
    label: 'Inappropriate photo',
    hint: 'Off-topic or unsafe imagery',
  },
  { value: 'other', label: 'Other issue', hint: 'Explain what looks wrong below' },
];

export interface ReportReviewSheetProps {
  open: boolean;
  reviewId: string | null;
  authorName?: string;
  returnPath?: string;
  onClose: () => void;
}

/**
 * Modal bottom sheet for flagging another user's review (OI-010, API §4.7).
 */
export function ReportReviewSheet({
  open,
  reviewId,
  authorName,
  returnPath,
  onClose,
}: ReportReviewSheetProps) {
  const { status: authStatus } = useAuth();
  const { showToast } = useToast();

  const [reason, setReason] = useState<ReportReason>('spam');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setReason('spam');
      setDetails('');
      setError(null);
      setSubmitting(false);
    }
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewId) return;
    setSubmitting(true);
    setError(null);

    try {
      const trimmed = details.trim();
      await api.reviews.report(reviewId, {
        reason,
        ...(trimmed.length > 0 ? { details: trimmed } : {}),
      });
      showToast({
        tone: 'ok',
        icon: 'check',
        message: 'Thanks — your report has been submitted for review.',
      });
      onClose();
    } catch (err) {
      setError(formatApiError(err, 'Could not submit report.'));
    } finally {
      setSubmitting(false);
    }
  };

  const loginNext = returnPath ? `?next=${encodeURIComponent(returnPath)}` : '';

  return (
    <BottomSheet
      mode="modal"
      open={open && Boolean(reviewId)}
      onClose={onClose}
      ariaLabel="Report review"
      header={
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-[17px] leading-[1.2] font-semibold text-[var(--tx)]">
              Report review
            </h2>
            {authorName ? (
              <p className="text-[12px] text-[var(--mu)] mt-0.5">
                Review by {authorName}
              </p>
            ) : null}
          </div>
          <IconButton label="Close report dialog" onClick={onClose}>
            <Icon name="x" size="sm" />
          </IconButton>
        </div>
      }
    >
      <div className="pb-4 space-y-3">
        {error ? <Note variant="err">{error}</Note> : null}

        {authStatus === 'unauthenticated' ? (
          <div className="space-y-4 py-2">
            <Note variant="info">Sign in to report reviews for moderation.</Note>
            <Link
              href={`/login${loginNext}`}
              className="h-[40px] w-full rounded-[8px] bg-[var(--pri)] text-[var(--prt)] font-medium text-[13px] inline-flex items-center justify-center"
            >
              Sign in
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3">
            <fieldset className="space-y-2">
              <legend className="text-[12px] font-medium text-[var(--mu)] mb-1.5">
                Why are you reporting this review?
              </legend>
              {REPORT_REASONS.map((opt) => {
                const checked = reason === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={`flex items-start gap-3 p-3 rounded-[var(--r)] border cursor-pointer transition-colors ${
                      checked
                        ? 'border-[var(--pri)] bg-[var(--pri-s)]'
                        : 'border-[var(--line)] bg-[var(--surf)]'
                    }`}
                  >
                    <input
                      type="radio"
                      name="report-reason"
                      value={opt.value}
                      checked={checked}
                      onChange={() => setReason(opt.value)}
                      className="mt-0.5 accent-[var(--pri)]"
                    />
                    <div>
                      <div className="font-medium text-[14px] text-[var(--tx)]">{opt.label}</div>
                      <div className="text-[12px] text-[var(--mu)]">{opt.hint}</div>
                    </div>
                  </label>
                );
              })}
            </fieldset>

            <label className="block">
              <span className="block text-[12px] font-medium text-[var(--mu)] mb-1.5">
                Additional details (optional)
              </span>
              <textarea
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Add helpful context for moderators…"
                className="w-full rounded-[10px] border border-[var(--line)] bg-[var(--bg)] px-3 py-2 text-[14px] text-[var(--tx)] focus:outline-none focus:border-[var(--tx)] resize-none"
              />
            </label>

            <div className="flex gap-2 pt-1">
              <Button variant="alt" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                {submitting ? 'Submitting…' : 'Submit report'}
              </Button>
            </div>
          </form>
        )}
      </div>
    </BottomSheet>
  );
}
