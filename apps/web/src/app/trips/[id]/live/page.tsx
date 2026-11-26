import React from 'react';
import { LiveTripScreen } from '@/features/live-trip/LiveTripScreen';

export default async function LiveTripPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <LiveTripScreen tripId={id} />;
}
