import React from 'react';
import { ReviewFormView } from '@/features/reviews/ReviewFormView';

export default async function WriteReviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ placeId: string }>;
  searchParams: Promise<{ reviewId?: string }>;
}) {
  const { placeId } = await params;
  const { reviewId } = await searchParams;
  return <ReviewFormView placeId={placeId} initialReviewId={reviewId} />;
}
