import React from 'react';
import { SavedItineraryEditor } from '@/features/planner/SavedItineraryEditor';

export default async function ItineraryEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <SavedItineraryEditor itineraryId={id} />;
}
