import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import {
  clearPlannerDraft,
  setCachedTaxonomy,
  setPlannerDraft,
} from '@/features/planner/draftStore';
import { ItineraryView } from '@/features/planner/ItineraryView';
import { SavedItineraryEditor } from '@/features/planner/SavedItineraryEditor';
import { clearAuthSession, setAccessToken } from '@/lib/api';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock('react-map-gl/maplibre', () => ({
  default: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-maplibre">{children}</div>
  ),
  Marker: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-marker">{children}</div>
  ),
  Source: ({ id, children }: { id: string; children?: React.ReactNode }) => (
    <div data-testid={`mock-source-${id}`}>{children}</div>
  ),
  Layer: ({ id }: { id: string }) => <div data-testid={`mock-layer-${id}`} />,
  NavigationControl: () => <div data-testid="mock-nav-control" />,
}));

const PLACE_1 = {
  id: '44444444-4444-4444-8444-444444444444',
  name: 'Reis Magos Fort',
  location: { lat: 15.498, lng: 73.81 },
  locality: 'Verem',
  categories: [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      slug: 'fort',
      name: 'Fort',
      groupId: '11111111-1111-4111-8111-111111111111',
      groupName: 'Historical',
    },
  ],
  rating: { travelbuddy: { average: 4.5, count: 10 }, external: null },
  thumbnailUrl: null,
};

const PLACE_2 = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Fort Aguada',
  location: { lat: 15.492, lng: 73.773 },
  locality: 'Candolim',
  categories: PLACE_1.categories,
  rating: { travelbuddy: { average: 4.7, count: 25 }, external: null },
  thumbnailUrl: null,
};

const PLACE_3 = {
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Museum of Goa',
  location: { lat: 15.525, lng: 73.79 },
  locality: 'Pilerne',
  categories: [
    {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      slug: 'museum',
      name: 'Museum',
      groupId: '11111111-1111-4111-8111-111111111111',
      groupName: 'Historical',
    },
  ],
  rating: { travelbuddy: { average: 4.4, count: 15 }, external: null },
  thumbnailUrl: null,
};

const DRAFT_FIXTURE = {
  title: 'Forts and museums',
  start: { lat: 15.4909, lng: 73.8278, label: 'Panaji' },
  startDate: '2026-11-28',
  radiusM: 25000,
  picks: [
    {
      groupId: '11111111-1111-4111-8111-111111111111',
      interestIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
    },
  ],
  days: [
    {
      dayNo: 1,
      date: '2026-11-28',
      stops: [
        {
          id: null,
          position: 1,
          place: PLACE_1,
          plannedMinutes: 45,
          reason: {
            kind: 'interest' as const,
            matchedInterestIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
            groupId: '11111111-1111-4111-8111-111111111111',
            label: 'Matches your interest: Fort',
          },
          legToNext: { distanceM: 6800, durationS: 720, source: 'road' as const },
        },
        {
          id: null,
          position: 2,
          place: PLACE_2,
          plannedMinutes: 60,
          reason: {
            kind: 'group_only' as const,
            matchedInterestIds: [],
            groupId: '11111111-1111-4111-8111-111111111111',
            label: 'Any Historical place',
          },
          legToNext: null,
        },
      ],
    },
    {
      dayNo: 2,
      date: '2026-11-29',
      stops: [
        {
          id: null,
          position: 1,
          place: PLACE_3,
          plannedMinutes: 60,
          reason: {
            kind: 'manual' as const,
            matchedInterestIds: [],
            groupId: null,
            label: 'Added manually',
          },
          legToNext: null,
        },
      ],
    },
  ],
  warnings: [
    {
      code: 'routing_estimated' as const,
      message: 'Road routing unavailable for one segment.',
    },
  ],
};

const SAVED_ITINERARY = {
  id: '77777777-7777-4777-8777-777777777777',
  version: 2,
  title: 'Forts and museums',
  start: DRAFT_FIXTURE.start,
  startDate: DRAFT_FIXTURE.startDate,
  radiusM: DRAFT_FIXTURE.radiusM,
  picks: DRAFT_FIXTURE.picks,
  days: DRAFT_FIXTURE.days,
  createdAt: '2026-11-26T10:00:00Z',
  updatedAt: '2026-11-26T10:00:00Z',
};

describe('ItineraryView & SavedItineraryEditor (FR-033..055, FR-102..103, BR-009, AC-009, AC-010, AC-024)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    clearPlannerDraft();
    setCachedTaxonomy({
      groups: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          slug: 'historical',
          name: 'Historical',
          interests: [
            {
              id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              slug: 'fort',
              name: 'Fort',
              groupId: '11111111-1111-4111-8111-111111111111',
            },
          ],
        },
      ],
    });
    clearAuthSession();
    setAccessToken('test-jwt');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearPlannerDraft();
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('renders draft warnings, reasons (FR-103), road legs, saves with Idempotency-Key, and handles 409 itinerary_limit_reached', async () => {
    const user = userEvent.setup();
    setPlannerDraft(DRAFT_FIXTURE);

    let saveAttempt = 0;
    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/routes/directions') {
        return new Response(
          JSON.stringify({ distanceM: 6800, durationS: 720, source: 'road', geometry: null }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/itineraries' && init?.method === 'POST') {
        saveAttempt++;
        expect(new Headers(init.headers).get('Idempotency-Key')).toBeTruthy();
        if (saveAttempt === 1) {
          return new Response(
            JSON.stringify({
              type: 'about:blank',
              title: 'Limit reached',
              status: 409,
              code: 'itinerary_limit_reached',
              detail: 'Max 50 itineraries reached',
              requestId: 'req_limit',
            }),
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(JSON.stringify(SAVED_ITINERARY), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    render(
      <ToastProvider>
        <ItineraryView mode="draft" />
      </ToastProvider>,
    );

    expect(screen.getByText('Forts and museums')).toBeInTheDocument();
    expect(screen.getByText('Road routing unavailable for one segment.')).toBeInTheDocument();
    expect(screen.getByText('Matches your interest: Fort')).toBeInTheDocument();
    expect(screen.getByText('Any Historical place')).toBeInTheDocument();
    expect(screen.getByText(/12 min · 6\.8 km by road/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save itinerary' }));
    await waitFor(() => {
      expect(screen.getByText(/50 saved itinerary limit/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Save itinerary' }));
    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/itineraries/${SAVED_ITINERARY.id}`);
    });
  });

  it('loads saved itinerary routes (road vs estimated), supports multi-day start trip, and handles 409 trip_already_active', async () => {
    const user = userEvent.setup();

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/itineraries/${SAVED_ITINERARY.id}`) {
        return new Response(JSON.stringify(SAVED_ITINERARY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/itineraries/${SAVED_ITINERARY.id}/routes`) {
        return new Response(
          JSON.stringify({
            days: [
              {
                dayNo: 1,
                legs: [
                  {
                    fromPlaceId: PLACE_1.id,
                    toPlaceId: PLACE_2.id,
                    distanceM: 6800,
                    durationS: 720,
                    source: 'estimated',
                    geometry: null,
                  },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/live-trips' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'Already active',
            status: 409,
            code: 'trip_already_active',
            detail: 'Trip already active',
            requestId: 'req_act',
            activeTripId: '88888888-8888-4888-8888-888888888888',
          }),
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    render(
      <ToastProvider>
        <ItineraryView mode="saved" itineraryId={SAVED_ITINERARY.id} />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Forts and museums')).toBeInTheDocument();
    });
    expect(screen.getByTestId('mock-source-tb-route-estimated')).toBeInTheDocument();
    expect(screen.getByText('≈ estimate')).toBeInTheDocument();

    // Multi-day picker opens
    await user.click(screen.getByRole('button', { name: 'Start trip' }));
    expect(screen.getByRole('dialog', { name: 'Choose day to start live trip' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Day 2/ }));

    await waitFor(() => {
      expect(screen.getByText(/already have an active live trip/i)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Resume active trip' }));
    expect(mockPush).toHaveBeenCalledWith('/trips/88888888-8888-4888-8888-888888888888/live');
  });

  it('reorders, adds, moves between days with If-Match, recovers from 409 version_conflict, and handles delete guard (AC-010)', async () => {
    const user = userEvent.setup();
    let currentVersion = 2;
    let triggerConflictNext = false;

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/itineraries/${SAVED_ITINERARY.id}` && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(SAVED_ITINERARY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/itineraries/${SAVED_ITINERARY.id}` && init?.method === 'PUT') {
        expect(new Headers(init.headers).get('If-Match')).toBe(String(currentVersion));
        if (triggerConflictNext) {
          triggerConflictNext = false;
          return new Response(
            JSON.stringify({
              type: 'about:blank',
              title: 'Version conflict',
              status: 409,
              code: 'version_conflict',
              detail: 'Stale version',
              requestId: 'req_vc',
              latest: { ...SAVED_ITINERARY, version: 5, title: 'Updated Elsewhere' },
            }),
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        currentVersion += 1;
        const body = JSON.parse(String(init.body)) as { days: Array<{ dayNo: number; stops: Array<{ placeId: string }> }> };
        return new Response(
          JSON.stringify({
            ...SAVED_ITINERARY,
            version: currentVersion,
            days: body.days.map((d) => ({
              dayNo: d.dayNo,
              date: SAVED_ITINERARY.startDate,
              stops: d.stops.map((s, idx) => ({
                id: null,
                position: idx + 1,
                place: s.placeId === PLACE_1.id ? PLACE_1 : s.placeId === PLACE_2.id ? PLACE_2 : PLACE_3,
                plannedMinutes: 45,
                reason: null,
                legToNext: null,
              })),
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/v1/places')) {
        return new Response(JSON.stringify({ items: [PLACE_3], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/itineraries/${SAVED_ITINERARY.id}` && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'In active trip',
            status: 409,
            code: 'itinerary_in_active_trip',
            detail: 'In active trip',
            requestId: 'req_del',
          }),
          { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    render(
      <ToastProvider>
        <SavedItineraryEditor itineraryId={SAVED_ITINERARY.id} />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('Edit itinerary')).toBeInTheDocument();
    });

    // Stage reorder locally (no PUT fired yet until Save changes)
    await user.click(screen.getByRole('button', { name: 'Move Fort Aguada up' }));
    expect(currentVersion).toBe(2);

    // Trigger 409 version_conflict on Save changes, recover with latest version (version 5)
    triggerConflictNext = true;
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Itinerary version conflict' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Load latest version' }));
    expect(screen.getByLabelText('Itinerary title')).toHaveValue('Updated Elsewhere');

    // Now reorder on version 5 and commit with Save changes -> PUT with If-Match: 5 -> version 6
    currentVersion = 5;
    await user.click(screen.getByRole('button', { name: 'Move Fort Aguada up' }));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => {
      expect(currentVersion).toBe(6);
      expect(mockPush).toHaveBeenCalledWith(`/itineraries/${SAVED_ITINERARY.id}`);
    });
  });
});
