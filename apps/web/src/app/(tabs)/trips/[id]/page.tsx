import React from 'react';
import { TripDetailView } from '@/features/trips/TripDetailView';

export default async function TripHistoryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <TripDetailView tripId={id} />;
}
