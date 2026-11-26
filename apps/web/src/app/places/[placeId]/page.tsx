import React from 'react';
import { PlaceDetailsView } from '@/features/discover/PlaceDetailsView';

export default async function PlaceDetailsPage({
  params,
}: {
  params: Promise<{ placeId: string }>;
}) {
  const { placeId } = await params;
  return <PlaceDetailsView placeId={placeId} />;
}
