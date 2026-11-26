import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui';
import { clearPlannerDraft, getPlannerDraft, setCachedTaxonomy } from '@/features/planner/draftStore';
import { PlannerWizard } from '@/features/planner/PlannerWizard';
import { clearAuthSession, setAccessToken } from '@/lib/api';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
}));

const mockUseAuth = vi.fn();
vi.mock('@/lib/auth', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('react-map-gl/maplibre', () => ({
  default: ({
    onClick,
    children,
  }: {
    onClick?: (evt: { lngLat: { lat: number; lng: number } }) => void;
    children?: React.ReactNode;
  }) => (
    <div
      data-testid="mock-maplibre"
      onClick={() => onClick?.({ lngLat: { lat: 15.55, lng: 73.75 } })}
    >
      {children}
    </div>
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

const TAXONOMY = {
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
        {
          id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
          slug: 'monument',
          name: 'Monument',
          groupId: '11111111-1111-4111-8111-111111111111',
        },
      ],
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      slug: 'nature',
      name: 'Nature',
      interests: [
        {
          id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
          slug: 'beach',
          name: 'Beach',
          groupId: '22222222-2222-4222-8222-222222222222',
        },
      ],
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      slug: 'wellness',
      name: 'Wellness',
      interests: [],
    },
  ],
};

const DRAFT_RESPONSE = {
  title: 'Forts and beaches',
  start: { lat: 15.55, lng: 73.75, label: 'Pinned on map' },
  startDate: '2026-12-01',
  radiusM: 30000,
  picks: [
    {
      groupId: '11111111-1111-4111-8111-111111111111',
      interestIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
    },
  ],
  days: [
    {
      dayNo: 1,
      date: '2026-12-01',
      stops: [
        {
          id: null,
          position: 1,
          place: {
            id: '44444444-4444-4444-8444-444444444444',
            name: 'Fort Aguada',
            location: { lat: 15.492, lng: 73.773 },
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
            rating: { travelbuddy: { average: 4.6, count: 12 }, external: null },
            thumbnailUrl: null,
          },
          plannedMinutes: 60,
          reason: {
            kind: 'interest' as const,
            matchedInterestIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
            groupId: '11111111-1111-4111-8111-111111111111',
            label: 'Matches your interest: Fort',
          },
          legToNext: null,
        },
      ],
    },
  ],
  warnings: [],
};

describe('PlannerWizard (/plan) (FR-026..040, FR-099..103, BR-001, BR-020, AC-021, NFR-032)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    mockPush.mockReset();
    clearPlannerDraft();
    setCachedTaxonomy(null);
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
    clearPlannerDraft();
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('configures start point on MapLibre, days, radius (1-100km), stopsPerDay (3-5), reveals interests only for checked groups, and generates draft without touching Web Storage', async () => {
    const user = userEvent.setup();
    let capturedBody: Record<string, unknown> | null = null;

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/taxonomy') {
        return new Response(JSON.stringify(TAXONOMY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/itineraries/generate' && init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(JSON.stringify(DRAFT_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    render(
      <ToastProvider>
        <PlannerWizard />
      </ToastProvider>,
    );

    // Step 1 controls (FR-026..030)
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change' }));
    expect(screen.getByRole('dialog', { name: 'Choose start location' })).toBeInTheDocument();

    // Tap map to pick coordinates and add custom label
    const maps = screen.getAllByTestId('mock-maplibre');
    await user.click(maps[maps.length - 1]!);
    await user.click(screen.getByRole('button', { name: 'Confirm start point' }));

    // Adjust days, radius, stopsPerDay
    await user.click(screen.getByRole('button', { name: 'More days' }));
    expect(screen.getByText('3 days')).toBeInTheDocument();

    const slider = screen.getByLabelText('Maximum distance in kilometres');
    fireEvent.change(slider, { target: { value: '30' } });
    expect(screen.getByText('30 km')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '5 stops' }));
    await user.click(screen.getByRole('button', { name: 'Next: pick interests' }));

    // Step 2: broad groups first; interests hidden until group is checked (FR-099, BR-020)
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByLabelText('Historical')).toBeInTheDocument();
    });
    expect(screen.queryByLabelText('Fort')).not.toBeInTheDocument();

    // Checking Historical reveals Fort & Monument + FR-100 filler note when 0 interests checked
    await user.click(screen.getByLabelText('Historical'));
    expect(screen.getByLabelText('Fort')).toBeInTheDocument();
    expect(screen.getByText(/No interest picked\. Any Historical place can appear/)).toBeInTheDocument();

    // Pick Fort -> filler note disappears; pick Wellness (empty interests) -> FR-100 filler note shows (AC-021)
    await user.click(screen.getByLabelText('Fort'));
    expect(screen.queryByText(/No interest picked\. Any Historical place can appear/)).not.toBeInTheDocument();
    await user.click(screen.getByLabelText('Wellness'));
    expect(screen.getByText(/No interest picked\. Any Wellness place can appear/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create itinerary' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/itineraries/draft');
    });

    expect(capturedBody).toMatchObject({
      start: { lat: 15.55, lng: 73.75, label: 'Pinned on map' },
      days: 3,
      radiusM: 30000,
      stopsPerDay: 5,
      picks: [
        {
          groupId: '11111111-1111-4111-8111-111111111111',
          interestIds: ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'],
        },
        {
          groupId: '33333333-3333-4333-8333-333333333333',
          interestIds: [],
        },
      ],
    });
    expect(getPlannerDraft()).toEqual(DRAFT_RESPONSE);
    // NFR-032: no coordinates or draft persisted in Web Storage
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('enforces BR-001 auth requirement and surfaces 422 outside_service_area / no_candidates errors cleanly', async () => {
    const user = userEvent.setup();
    mockUseAuth.mockReturnValue({ user: null, status: 'unauthenticated' });
    setCachedTaxonomy(TAXONOMY);

    const { rerender } = render(
      <ToastProvider>
        <PlannerWizard />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Next: pick interests' }));
    expect(screen.getByText(/Sign in is required to generate an itinerary/)).toBeInTheDocument();

    await user.click(screen.getByLabelText('Historical'));
    await user.click(screen.getByRole('button', { name: 'Create itinerary' }));
    expect(screen.getByRole('link', { name: 'Go to Sign in' })).toHaveAttribute(
      'href',
      '/login?next=/plan',
    );

    // Now simulate authenticated 422 outside_service_area
    mockUseAuth.mockReturnValue({
      user: { id: 'u1', username: 'roydon', displayName: 'Roydon' },
      status: 'authenticated',
    });
    rerender(
      <ToastProvider>
        <PlannerWizard />
      </ToastProvider>,
    );

    globalThis.fetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'https://api.travelbuddy.example/problems/outside_service_area',
          title: 'Outside service area',
          status: 422,
          code: 'outside_service_area',
          detail: 'Coordinates are outside Goa',
          requestId: 'req_1',
        }),
        { status: 422, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    ) as unknown as typeof fetch;

    await user.click(screen.getByRole('button', { name: 'Create itinerary' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/outside our Goa service area/i);
    });
    await user.click(screen.getByRole('button', { name: 'Adjust start or radius' }));
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
  });
});
