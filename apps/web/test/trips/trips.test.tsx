import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { TripDetailView } from '@/features/trips/TripDetailView';
import { TripsHub } from '@/features/trips/TripsHub';
import { clearAuthSession, setAccessToken } from '@/lib/api';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const mockUseAuth = vi.fn();
vi.mock('@/lib/auth', () => ({
  useAuth: () => mockUseAuth(),
}));

const PLACE_AGUADA = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Fort Aguada',
  location: { lat: 15.492345, lng: 73.773456 },
  locality: 'Candolim',
  categories: [
    {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      slug: 'fort',
      name: 'Fort',
      groupId: '11111111-1111-4111-8111-111111111111',
      groupName: 'Historical',
    },
  ],
  rating: { travelbuddy: { average: 4.7, count: 25 }, external: null },
  thumbnailUrl: null,
};

const ACTIVE_TRIP = {
  id: '88888888-8888-4888-8888-888888888888',
  itineraryId: '77777777-7777-4777-8777-777777777777',
  dayNo: 1,
  status: 'active' as const,
  startedAt: '2026-11-28T09:00:00Z',
  endedAt: null,
  currentStopId: '99999999-9999-4999-8999-999999999992',
  allStopsResolved: false,
  version: 2,
  stops: [
    {
      id: '99999999-9999-4999-8999-999999999991',
      placeId: PLACE_AGUADA.id,
      place: PLACE_AGUADA,
      position: 1,
      status: 'visited' as const,
      visitedAt: '2026-11-28T09:30:00Z',
      visitedBy: 'auto' as const,
    },
    {
      id: '99999999-9999-4999-8999-999999999992',
      placeId: PLACE_AGUADA.id,
      place: { ...PLACE_AGUADA, name: 'Chapora Fort' },
      position: 2,
      status: 'current' as const,
      visitedAt: null,
      visitedBy: null,
    },
  ],
};

const ENDED_TRIP = {
  ...ACTIVE_TRIP,
  id: 'abababab-abab-4bab-8bab-abababababab',
  status: 'ended' as const,
  endedAt: '2026-11-28T12:00:00Z',
  currentStopId: null,
  allStopsResolved: true,
  stops: [
    ACTIVE_TRIP.stops[0]!,
    {
      ...ACTIVE_TRIP.stops[1]!,
      status: 'skipped' as const,
    },
  ],
};

describe('TripsHub (/trips) & TripDetailView (/trips/[id]) (FR-043, FR-061, FR-064, FR-072, OI-015, BR-019, NFR-032)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    clearAuthSession();
    setAccessToken('test-jwt');
    localStorage.clear();
    sessionStorage.clear();
    mockUseAuth.mockReturnValue({
      user: { id: 'u1', username: 'roydon', displayName: 'Roydon' },
      status: 'authenticated',
    });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('renders Live now card, Planned itineraries with cursor pagination, and Completed tab with trip deletion', async () => {
    const user = userEvent.setup();
    let deletedEnded = false;

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/live-trips/active') {
        return new Response(JSON.stringify(ACTIVE_TRIP), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/itineraries?limit=20') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: '77777777-7777-4777-8777-777777777777',
                title: 'Forts and museums',
                startDate: '2026-11-28',
                dayCount: 2,
                stopCount: 8,
                updatedAt: '2026-11-26T10:00:00Z',
              },
            ],
            nextCursor: 'cursor-2',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/itineraries?limit=20&cursor=cursor-2') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: '77777777-7777-4777-8777-777777777778',
                title: 'South Goa beaches',
                startDate: '2026-12-12',
                dayCount: 1,
                stopCount: 5,
                updatedAt: '2026-11-26T10:00:00Z',
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/live-trips?limit=20') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: ENDED_TRIP.id,
                itineraryId: ENDED_TRIP.itineraryId,
                dayNo: 1,
                status: 'ended',
                startedAt: ENDED_TRIP.startedAt,
                endedAt: ENDED_TRIP.endedAt,
                visitedCount: 1,
                skippedCount: 1,
                stopCount: 2,
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/v1/live-trips/${ENDED_TRIP.id}` && init?.method === 'DELETE') {
        deletedEnded = true;
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    render(
      <ToastProvider>
        <TripsHub />
      </ToastProvider>,
    );

    // Active live trip card + Planned tab
    await waitFor(() => {
      expect(screen.getByText('Live now')).toBeInTheDocument();
    });
    expect(screen.getByText('Day 1 · 1 of 2 stops done')).toBeInTheDocument();
    expect(screen.getAllByText('Forts and museums').length).toBeGreaterThanOrEqual(1);

    // Cursor pagination Load more
    await user.click(screen.getByRole('button', { name: 'Load more itineraries' }));
    await waitFor(() => {
      expect(screen.getByText('South Goa beaches')).toBeInTheDocument();
    });

    // Resume live trip
    await user.click(screen.getByRole('button', { name: 'Resume live trip' }));
    expect(mockPush).toHaveBeenCalledWith(`/trips/${ACTIVE_TRIP.id}/live`);

    // Switch to Completed tab and delete ended trip (OI-015)
    await user.click(screen.getByRole('tab', { name: 'Completed' }));
    expect(screen.getByText(/1 visited · 1 skipped · 2 stops/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Delete completed trip/i }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => {
      expect(deletedEnded).toBe(true);
    });
  });

  it('displays completed trip statuses and timestamps without exposing coordinates (FR-072, BR-019, NFR-032)', async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `/v1/live-trips/${ENDED_TRIP.id}`) {
        return new Response(JSON.stringify(ENDED_TRIP), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/itineraries/${ENDED_TRIP.itineraryId}`) {
        return new Response(JSON.stringify({ id: ENDED_TRIP.itineraryId, title: 'North Goa Loop' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    const { container } = render(
      <ToastProvider>
        <TripDetailView tripId={ENDED_TRIP.id} />
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('North Goa Loop')).toBeInTheDocument();
    });
    expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
    expect(screen.getByText(/Visited at .* \(auto\)/)).toBeInTheDocument();
    expect(screen.getAllByText('Skipped')).toHaveLength(2);

    // FR-072 / NFR-032: No coordinates rendered or stored
    expect(container.textContent).not.toContain('15.492345');
    expect(container.textContent).not.toContain('73.773456');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
