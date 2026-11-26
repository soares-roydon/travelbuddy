import React from 'react';
import { ItineraryView } from '@/features/planner/ItineraryView';

export default async function ItineraryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ItineraryView mode="saved" itineraryId={id} />;
}
