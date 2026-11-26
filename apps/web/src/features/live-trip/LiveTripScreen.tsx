'use client';

import type { LiveTrip, LiveTripStop, StopStatus } from '@travelbuddy/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GOA_DEFAULT_CENTER, MapView, type MapMarkerItem } from '@/components/map/MapView';
import { Icon } from '@/components/svg/Icon';
import {
  AzulejoTile,
  BottomSheet,
  Button,
  Note,
  TextButton,
  useToast,
} from '@/components/ui';
import { ApiError, type RouteLeg, api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { AlternativesView, type AlternativesViewMode } from './AlternativesView';
import {
  buildLiveTripRouteLines,
  estimateDurationFromMeters,
  formatDistance,
  formatDuration,
  formatVisitTime,
  haversineDistanceM,
} from './geometry';
import { useLiveLocation } from './useLiveLocation';
import { WsRequestError, useLiveTripSocket } from './useLiveTripSocket';

export interface LiveTripScreenProps {
  tripId: string;
}

function nextIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `stop-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Full Live Trip experience for `/trips/[id]/live` (FR-061..083, FR-096..098, BR-011..019, NFR-030..032).
 */
export function LiveTripScreen({ tripId }: LiveTripScreenProps) {
  const router = useRouter();
  const { status: authStatus } = useAuth();
  const { showToast } = useToast();

  const [trip, setTrip] = useState<LiveTrip | null>(null);
  const [routeLegs, setRouteLegs] = useState<RouteLeg[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingStopAction, setPendingStopAction] = useState<string | null>(null);

  const [alternativesMode, setAlternativesMode] = useState<AlternativesViewMode | null>(null);
  const [endConfirmOpen, setEndConfirmOpen] = useState(false);
  const [endingTrip, setEndingTrip] = useState(false);

  const tripRef = useRef<LiveTrip | null>(null);
  tripRef.current = trip;

  const refreshRoutes = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await api.liveTrips.getRoutes(tripId, signal);
        setRouteLegs(res.legs);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        // NFR-014 / AC-019: route fetch failure is non-blocking; fallback straight lines remain
      }
    },
    [tripId],
  );

  const loadInitialTrip = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setLoadError(null);
      try {
        const loaded = await api.liveTrips.getById(tripId, signal);
        setTrip(loaded);
        if (loaded.status === 'active') {
          void refreshRoutes(signal);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiError) {
          setLoadError(
            err.code === 'not_found'
              ? 'This live trip could not be found.'
              : err.detail,
          );
        } else {
          setLoadError('Unable to load live trip. Check your connection and try again.');
        }
      } finally {
        setLoading(false);
      }
    },
    [tripId, refreshRoutes],
  );

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      if (authStatus === 'unauthenticated') {
        setLoading(false);
      }
      return;
    }

    const controller = new AbortController();
    void loadInitialTrip(controller.signal);
    return () => controller.abort();
  }, [authStatus, loadInitialTrip]);

  const handleTripStateFromServer = useCallback(
    (nextTrip: LiveTrip) => {
      setTrip(nextTrip);
      if (nextTrip.status === 'active') {
        void refreshRoutes();
      }
    },
    [refreshRoutes],
  );

  const handleArrivalDetected = useCallback(
    (event: { stopId: string; visitedAt: string }) => {
      const stop = tripRef.current?.stops.find((s) => s.id === event.stopId);
      const placeName = stop?.place.name ?? 'this stop';
      const timeText = formatVisitTime(event.visitedAt);

      // SPEC §3.5 #3 & API §11.7: visited stops are final (visited -> upcoming returns 409 invalid_transition),
      // so arrival toast celebrates the visit without offering an unsupported Undo action.
      showToast({
        icon: 'check',
        tone: 'ok',
        message: (
          <span>
            Arrived at <b>{placeName}</b>. Marked visited{timeText ? ` at ${timeText}` : ''}.
          </span>
        ),
      });
    },
    [showToast],
  );

  const handleTripEndedFromServer = useCallback(() => {
    setTrip((prev) => (prev ? { ...prev, status: 'ended' } : prev));
  }, []);

  const isTripActive = trip?.status === 'active';

  const socket = useLiveTripSocket({
    tripId,
    enabled: authStatus === 'authenticated' && Boolean(isTripActive),
    onTripState: handleTripStateFromServer,
    onArrivalDetected: handleArrivalDetected,
    onTripEnded: handleTripEndedFromServer,
  });

  const location = useLiveLocation({
    enabled: authStatus === 'authenticated' && Boolean(isTripActive),
    onValidFix: (fix) => {
      socket.sendPosition(fix);
    },
  });

  const { sendPosition, connectionState: wsConnectionState } = socket;
  // Push cached valid position immediately once WebSocket finishes authenticating
  useEffect(() => {
    if (
      wsConnectionState === 'connected' &&
      location.status === 'watching' &&
      location.position
    ) {
      sendPosition(location.position);
    }
  }, [wsConnectionState, location.status, location.position, sendPosition]);

  const handleStopSharing = useCallback(() => {
    // BR-019 / NFR-032: Immediately clear transient coordinates and stop GPS watch
    location.stopSharing();
  }, [location]);

  const markStop = useCallback(
    async (
      stop: LiveTripStop,
      targetStatus: Exclude<StopStatus, 'current'>,
      options?: { showUndoForSkip?: boolean },
    ) => {
      if (!tripRef.current) return;
      const currentTrip = tripRef.current;
      const idempotencyKey = nextIdempotencyKey();
      setPendingStopAction(`${stop.id}:${targetStatus}`);
      setActionError(null);

      const applyRestFallback = async () =>
        api.liveTrips.markStop(
          currentTrip.id,
          stop.id,
          {
            status: targetStatus,
            expectedVersion: currentTrip.version,
          },
          idempotencyKey,
        );

      try {
        let updated: LiveTrip;
        if (socket.connectionState === 'connected') {
          try {
            updated = await socket.markStopWs({
              stopId: stop.id,
              status: targetStatus,
              expectedVersion: currentTrip.version,
              idempotencyKey,
            });
          } catch (wsErr) {
            if (
              wsErr instanceof WsRequestError &&
              (wsErr.code === 'ws_unavailable' ||
                wsErr.code === 'ws_timeout' ||
                wsErr.code === 'ws_disconnected' ||
                wsErr.code === 'ws_closed')
            ) {
              updated = await applyRestFallback();
            } else {
              throw wsErr;
            }
          }
        } else {
          updated = await applyRestFallback();
        }

        handleTripStateFromServer(updated);

        // SPEC §3.5 #3: `skipped -> upcoming` IS allowed by API §5.4 and can offer Undo
        if (targetStatus === 'skipped' && options?.showUndoForSkip !== false) {
          showToast({
            icon: 'skip',
            tone: 'info',
            message: (
              <span>
                Skipped <b>{stop.place.name}</b>.
              </span>
            ),
            actionLabel: 'Undo',
            onAction: () => {
              const latestStop = tripRef.current?.stops.find((s) => s.id === stop.id) ?? stop;
              void markStop(latestStop, 'upcoming', { showUndoForSkip: false });
            },
          });
        }
      } catch (err) {
        if (err instanceof WsRequestError) {
          if (err.code === 'version_conflict' && err.latest) {
            handleTripStateFromServer(err.latest);
            setActionError('Your trip updated elsewhere. Showing the latest stops.');
          } else if (err.code === 'invalid_transition') {
            setActionError('This stop has already been marked and cannot be changed.');
          } else {
            setActionError(`Could not update stop (${err.code}).`);
          }
        } else if (err instanceof ApiError) {
          if (err.code === 'version_conflict' && err.latest) {
            handleTripStateFromServer(err.latest as LiveTrip);
            setActionError('Your trip updated elsewhere. Showing the latest stops.');
          } else {
            setActionError(err.detail);
          }
        } else {
          setActionError('Unable to update stop right now. Please try again.');
        }
      } finally {
        setPendingStopAction(null);
      }
    },
    [socket, handleTripStateFromServer, showToast],
  );

  const handleConfirmEndTrip = useCallback(async () => {
    if (!trip) return;
    setEndingTrip(true);
    setActionError(null);
    try {
      // BR-019 / FR-097: Clear transient GPS state and close WS cleanly before/on trip end
      location.stopSharing();
      socket.disconnect();
      const ended = await api.liveTrips.end(trip.id);
      setTrip(ended);
      setEndConfirmOpen(false);
      router.push(`/trips/${trip.id}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setActionError(err.detail);
      } else {
        setActionError('Failed to end trip. Please try again.');
      }
    } finally {
      setEndingTrip(false);
    }
  }, [trip, location, socket, router]);

  const sortedStops = useMemo(
    () => (trip ? [...trip.stops].sort((a, b) => a.position - b.position) : []),
    [trip],
  );

  const currentStop = useMemo(() => {
    if (!trip) return null;
    if (trip.currentStopId) {
      return sortedStops.find((s) => s.id === trip.currentStopId) ?? null;
    }
    return sortedStops.find((s) => s.status === 'current') ?? null;
  }, [trip, sortedStops]);

  const otherStops = useMemo(
    () =>
      currentStop
        ? sortedStops.filter((s) => s.id !== currentStop.id)
        : sortedStops,
    [sortedStops, currentStop],
  );

  const resolvedCount = useMemo(
    () =>
      sortedStops.filter((s) => s.status === 'visited' || s.status === 'skipped').length,
    [sortedStops],
  );

  const routeLines = useMemo(
    () => (trip ? buildLiveTripRouteLines(trip, routeLegs) : []),
    [trip, routeLegs],
  );

  const legByToPlaceId = useMemo(
    () => new Map(routeLegs.map((leg) => [leg.toPlaceId, leg])),
    [routeLegs],
  );

  const mapCenter = useMemo(() => {
    if (currentStop) return currentStop.place.location;
    if (location.position) return { lat: location.position.lat, lng: location.position.lng };
    if (sortedStops[0]) return sortedStops[0].place.location;
    return { lat: GOA_DEFAULT_CENTER.lat, lng: GOA_DEFAULT_CENTER.lng };
  }, [currentStop, location.position, sortedStops]);

  const mapMarkers = useMemo<MapMarkerItem[]>(() => {
    const stopMarkers: MapMarkerItem[] = sortedStops.map((stop) => ({
      id: `stop-${stop.id}`,
      lat: stop.place.location.lat,
      lng: stop.place.location.lng,
      kind: 'stop',
      stopNumber: stop.position,
      stopStatus: stop.status,
    }));

    if (location.position) {
      stopMarkers.push({
        id: 'user-position',
        lat: location.position.lat,
        lng: location.position.lng,
        kind: 'user',
        paused:
          location.status !== 'watching' || socket.connectionState !== 'connected',
      });
    }

    return stopMarkers;
  }, [sortedStops, location.position, location.status, socket.connectionState]);

  const currentLegInfo = useMemo(() => {
    if (!currentStop) return null;
    const matchedLeg = legByToPlaceId.get(currentStop.placeId);
    if (matchedLeg) {
      return {
        distanceM: matchedLeg.distanceM,
        durationS: matchedLeg.durationS,
        source: matchedLeg.source,
      };
    }

    const origin =
      location.position ??
      sortedStops
        .slice()
        .reverse()
        .find((s) => s.position < currentStop.position)?.place.location;

    if (!origin) return null;
    const straightM = haversineDistanceM(origin, currentStop.place.location);
    const detourM = straightM * 1.4;
    return {
      distanceM: detourM,
      durationS: estimateDurationFromMeters(detourM),
      source: 'estimated' as const,
    };
  }, [currentStop, legByToPlaceId, location.position, sortedStops]);

  if (authStatus === 'loading' || loading) {
    return (
      <div className="flex-1 flex flex-col bg-[var(--salt)] p-5 gap-4" aria-label="Loading live trip">
        <div className="h-[260px] rounded-3xl bg-[var(--line)] animate-pulse" />
        <div className="bg-white rounded-3xl p-5 space-y-3 shadow-xs animate-pulse">
          <div className="h-4 w-24 bg-[var(--line)] rounded" />
          <div className="h-7 w-3/4 bg-[var(--line)] rounded" />
          <div className="h-12 bg-[var(--line)] rounded-2xl" />
          <div className="h-12 bg-[var(--line)] rounded-2xl" />
        </div>
      </div>
    );
  }

  if (authStatus === 'unauthenticated') {
    return (
      <div className="flex-1 flex flex-col justify-center p-6 gap-4 bg-[var(--salt)]">
        <Note variant="info">
          Sign in to follow your live trip, stream arrival detection, and manage stops.
        </Note>
        <Link
          href="/login"
          className="h-[50px] rounded-[14px] bg-[var(--azul)] text-white font-bold text-[15.5px] flex items-center justify-center"
        >
          Sign in to continue
        </Link>
      </div>
    );
  }

  if (loadError || !trip) {
    return (
      <div className="flex-1 flex flex-col justify-center p-6 gap-4 bg-[var(--salt)]">
        <Note variant="err">{loadError ?? 'Live trip unavailable.'}</Note>
        <div className="flex gap-2.5">
          <Button variant="primary" onClick={() => void loadInitialTrip()}>
            Retry
          </Button>
          <Link
            href="/trips"
            className="h-[50px] flex-1 rounded-[14px] bg-white text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] font-bold text-[15.5px] flex items-center justify-center"
          >
            Back to trips
          </Link>
        </div>
      </div>
    );
  }

  if (trip.status === 'ended') {
    const visitedCount = sortedStops.filter((s) => s.status === 'visited').length;
    const skippedCount = sortedStops.filter((s) => s.status === 'skipped').length;
    return (
      <div className="flex-1 flex flex-col justify-center p-6 gap-4 bg-[var(--salt)]">
        <div className="bg-white rounded-[20px] p-5 shadow-[0_0_0_1px_var(--line)] space-y-3">
          <span className="inline-block text-[11.5px] font-bold px-2.5 py-0.5 rounded-[9px] bg-[var(--palm-t)] text-[var(--palm)]">
            Trip ended
          </span>
          <h1 className="font-[family-name:var(--f-d)] text-[22px] font-bold">
            Day {trip.dayNo} summary
          </h1>
          <p className="text-[14px] text-[var(--ink2)] tn">
            Visited {visitedCount} of {sortedStops.length} stops
            {skippedCount > 0 ? ` · ${skippedCount} skipped` : ''}.
          </p>
          <div className="flex gap-2.5 pt-2">
            <Link
              href={`/trips/${trip.id}`}
              className="h-[50px] flex-1 rounded-[14px] bg-[var(--azul)] text-white font-bold text-[15px] flex items-center justify-center"
            >
              View trip summary
            </Link>
            <Link
              href="/trips"
              className="h-[50px] flex-1 rounded-[14px] bg-white text-[var(--azul)] shadow-[inset_0_0_0_1.5px_var(--azul-m)] font-bold text-[15px] flex items-center justify-center"
            >
              All trips
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (alternativesMode !== null) {
    return (
      <AlternativesView
        trip={trip}
        currentStop={currentStop}
        livePosition={location.position}
        isSharingLocation={location.status === 'watching'}
        isWsConnected={socket.connectionState === 'connected'}
        initialMode={alternativesMode}
        requestAlternativesWs={socket.requestAlternativesWs}
        onTripUpdated={handleTripStateFromServer}
        onRequestEnableGps={location.startSharing}
        onClose={() => setAlternativesMode(null)}
      />
    );
  }

  const isReconnecting =
    socket.connectionState === 'reconnecting' || socket.connectionState === 'disconnected';
  const isSuperseded = socket.superseded || socket.connectionState === 'superseded';
  const isSharingActive = location.status === 'watching' && socket.connectionState === 'connected';
  const hasGpsFix = location.status === 'watching' && location.position !== null;

  return (
    <div className="relative flex-1 flex flex-col min-h-dvh bg-[var(--salt)] overflow-hidden">
      {/* Live MapLibre canvas */}
      <div className="relative flex-1 min-h-[340px]">
        <MapView
          center={mapCenter}
          zoom={12}
          markers={mapMarkers}
          routes={routeLines}
        />

        {/* Floating top overlays matching docs/designs/live-trip.html */}
        <div className="absolute top-3 left-3 right-3 z-10 flex flex-col gap-2">
          {isReconnecting ? (
            <Note
              variant="warn"
              icon="spin"
              spinning
              className="shadow-[0_4px_14px_rgba(16,32,80,0.2)]"
            >
              <b>Connection lost. Reconnecting.</b>
              <br />
              Your progress is saved and you can still mark stops yourself.
            </Note>
          ) : null}

          {isSuperseded ? (
            <Note variant="warn" className="shadow-[0_4px_14px_rgba(16,32,80,0.2)]">
              <div className="flex items-center justify-between gap-2">
                <span>
                  <b>Opened in another session.</b> Manual controls still work here.
                </span>
                <TextButton
                  className="px-2 py-1 text-[13px]"
                  onClick={socket.reconnectNow}
                >
                  Reconnect
                </TextButton>
              </div>
            </Note>
          ) : null}

          <div className="flex items-center justify-between gap-2">
            {isSharingActive ? (
              <span className="inline-flex items-center gap-[10px] h-[40px] pl-[14px] pr-[6px] rounded-[20px] bg-white shadow-[0_2px_10px_rgba(16,32,80,0.2)] font-bold text-[13px] text-[var(--ink)]">
                <span className="tb-dot" aria-hidden="true" />
                <span>Sharing location</span>
                <span className="w-[1px] h-[18px] bg-[var(--line)]" aria-hidden="true" />
                <TextButton
                  tone="danger"
                  className="px-[10px] py-1 text-[13px]"
                  onClick={handleStopSharing}
                >
                  Stop
                </TextButton>
              </span>
            ) : (
              <span className="inline-flex items-center gap-[10px] h-[40px] px-[14px] rounded-[20px] bg-white shadow-[0_2px_10px_rgba(16,32,80,0.2)] font-bold text-[13px] text-[var(--ink)]">
                <span className="tb-dot off" aria-hidden="true" />
                <span>Location paused</span>
                {location.status === 'paused' || location.status === 'denied' || location.status === 'unavailable' ? (
                  <>
                    <span className="w-[1px] h-[18px] bg-[var(--line)]" aria-hidden="true" />
                    <TextButton
                      className="px-1 py-1 text-[13px]"
                      onClick={location.startSharing}
                    >
                      Resume
                    </TextButton>
                  </>
                ) : null}
              </span>
            )}

            <span className="inline-flex items-center h-[40px] px-[14px] rounded-[20px] bg-white shadow-[0_2px_10px_rgba(16,32,80,0.2)] font-bold text-[13px] text-[var(--ink)] tn">
              {resolvedCount} of {sortedStops.length} done
            </span>
          </div>

          {location.lowAccuracyWarning && location.status === 'watching' ? (
            <Note variant="warn" className="shadow-[0_4px_14px_rgba(16,32,80,0.16)] py-2">
              Waiting for a sharper GPS signal (&gt; 50 m accuracy fixes are skipped).
            </Note>
          ) : null}
        </div>
      </div>

      {/* Docked bottom sheet matching docs/designs/live-trip.html */}
      <BottomSheet className="max-h-[56dvh]">
        <div className="pb-7">
          {actionError ? (
            <Note variant="err" className="mb-3">
              {actionError}
            </Note>
          ) : null}

          {trip.allStopsResolved || !currentStop ? (
            <div className="space-y-3 mb-4">
              <Note variant="ok">
                <b>All stops for today are resolved.</b> You can end your trip whenever you&apos;re
                ready.
              </Note>
              <Button variant="primary" onClick={() => setEndConfirmOpen(true)}>
                End trip
              </Button>
            </div>
          ) : (
            <div>
              <div className="text-[12px] text-[var(--ink2)] mb-1.5">
                {isReconnecting ? 'Current stop' : 'Next stop'}
              </div>

              <div className="flex items-start gap-3">
                <AzulejoTile
                  position={currentStop.position}
                  state="current"
                  size="lg"
                />
                <div className="flex-1 min-w-0">
                  <div className="font-[family-name:var(--f-d)] text-[20px] font-bold leading-[1.15] tracking-[-0.02em]">
                    {currentStop.place.name}
                  </div>
                  <div className="text-[13px] text-[var(--ink2)] mt-0.5">
                    {[currentStop.place.locality, currentStop.place.categories[0]?.name]
                      .filter(Boolean)
                      .join(' · ') || 'Planned stop'}
                  </div>
                </div>

                {currentLegInfo ? (
                  <div className="text-right flex-none">
                    <b className="font-bold text-[14px] tn">
                      {currentLegInfo.source === 'estimated' ? '~' : ''}
                      {formatDuration(currentLegInfo.durationS)}
                    </b>
                    <div className="text-[12px] text-[var(--ink2)] tn">
                      {formatDistance(currentLegInfo.distanceM)}{' '}
                      {currentLegInfo.source === 'road' ? 'by road' : 'est.'}
                    </div>
                  </div>
                ) : null}
              </div>

              {isReconnecting ? (
                <Note variant="info" className="mt-3 mb-3">
                  Arrival can&apos;t be detected right now. Mark each stop yourself until we
                  reconnect.
                </Note>
              ) : (
                <div className="h-3.5" />
              )}

              <div className="flex gap-2.5">
                <Button
                  variant="primary"
                  className="flex-1"
                  loading={pendingStopAction === `${currentStop.id}:visited`}
                  disabled={pendingStopAction !== null}
                  onClick={() => void markStop(currentStop, 'visited')}
                >
                  <Icon name="check" size="sm" />
                  Mark visited
                </Button>
                <Button
                  variant="alt"
                  className="flex-1"
                  loading={pendingStopAction === `${currentStop.id}:skipped`}
                  disabled={pendingStopAction !== null}
                  onClick={() => void markStop(currentStop, 'skipped')}
                >
                  <Icon name="skip" size="sm" />
                  Skip
                </Button>
              </div>

              <button
                type="button"
                onClick={() =>
                  setAlternativesMode(hasGpsFix ? 'results' : 'picker')
                }
                className="w-full flex items-center justify-between py-3.5 mt-1.5 border-b border-[var(--line)] text-[15px] text-left hover:bg-[var(--salt)]/60 rounded-lg px-1 transition-colors"
              >
                <span className="flex items-center gap-3 font-medium">
                  <Icon
                    name={hasGpsFix ? 'swap' : 'pin'}
                    size="sm"
                    className="text-[var(--azul)]"
                  />
                  {hasGpsFix
                    ? 'Find nearby alternatives'
                    : 'Pick a point on the map for alternatives'}
                </span>
                <Icon name="next" size="sm" className="text-[var(--ink3)]" />
              </button>
            </div>
          )}

          {/* Today list */}
          {otherStops.length > 0 ? (
            <div className="mt-3">
              <h2 className="font-[family-name:var(--f-d)] text-[16px] font-bold tracking-[-0.015em] mb-1">
                Today
              </h2>
              <div>
                {otherStops.map((stop) => {
                  const leg = legByToPlaceId.get(stop.placeId);
                  return (
                    <div key={stop.id} className="flex items-center gap-3 py-2">
                      <AzulejoTile
                        position={stop.position}
                        state={stop.status}
                        size="sm"
                      />
                      <span className="flex-1 min-w-0 font-medium truncate">
                        {stop.place.name}
                      </span>

                      {stop.status === 'visited' ? (
                        <span className="text-[12px] text-[var(--ink2)] tn">
                          {formatVisitTime(stop.visitedAt) || 'Visited'}
                        </span>
                      ) : stop.status === 'skipped' ? (
                        <div className="flex items-center gap-1">
                          <span className="text-[12px] text-[var(--lat)]">Skipped</span>
                          <TextButton
                            className="py-1 px-2 text-[12.5px]"
                            disabled={pendingStopAction !== null}
                            onClick={() =>
                              void markStop(stop, 'upcoming', { showUndoForSkip: false })
                            }
                          >
                            Restore
                          </TextButton>
                        </div>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12px] text-[var(--ink2)] tn">
                            {leg ? `~${formatDuration(leg.durationS)}` : 'Upcoming'}
                          </span>
                          <button
                            type="button"
                            aria-label={`Mark ${stop.place.name} visited`}
                            disabled={pendingStopAction !== null}
                            onClick={() => void markStop(stop, 'visited')}
                            className="p-1.5 rounded-lg text-[var(--azul)] hover:bg-[var(--azul-t)]"
                          >
                            <Icon name="check" size="xs" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {!trip.allStopsResolved && currentStop ? (
            <div className="mt-3">
              <Button
                variant="alt"
                className="text-[var(--lat)]"
                onClick={() => setEndConfirmOpen(true)}
              >
                End trip
              </Button>
            </div>
          ) : null}
        </div>
      </BottomSheet>

      {/* End trip confirmation modal (SPEC §3.5 #4) */}
      <BottomSheet
        open={endConfirmOpen}
        mode="modal"
        ariaLabel="End live trip confirmation"
        onClose={() => {
          if (!endingTrip) setEndConfirmOpen(false);
        }}
      >
        <div className="pt-1 pb-2 space-y-3">
          <h2 className="font-[family-name:var(--f-d)] text-[20px] font-bold">
            End this live trip?
          </h2>
          <p className="text-[14px] text-[var(--ink2)] leading-[1.45]">
            Your visited stops and timestamps will be saved to trip history. Live location is
            discarded immediately.
          </p>
          <div className="flex flex-col gap-2.5 pt-2">
            <Button
              variant="primary"
              loading={endingTrip}
              onClick={() => void handleConfirmEndTrip()}
            >
              End trip
            </Button>
            <Button
              variant="alt"
              disabled={endingTrip}
              onClick={() => setEndConfirmOpen(false)}
            >
              Keep going
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}
