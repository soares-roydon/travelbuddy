import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import { clearAuthSession } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

const mockPush = vi.fn();
const mockBack = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack }),
  usePathname: () => '/places/place-1',
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { PlaceDetailsView } from '@/features/discover/PlaceDetailsView';

const MOCK_USER = {
  id: 'user-me',
  email: 'roydon@example.com',
  username: 'roydon',
  displayName: 'Roydon',
  avatarUrl: null,
  providers: ['password'] as ('password' | 'google')[],
  createdAt: '2026-11-26T00:00:00Z',
};

const PHOTO_1 = {
  id: 'photo-1',
  source: 'curated' as const,
  urls: {
    thumb: 'https://cdn.example/p1-thumb.webp',
    medium: 'https://cdn.example/p1-med.webp',
    large: 'https://cdn.example/p1-large.webp',
  },
  width: 1200,
  height: 800,
  credit: 'Goa Heritage',
  reviewId: null,
};

const PHOTO_2 = {
  id: 'photo-2',
  source: 'community' as const,
  urls: {
    thumb: 'https://cdn.example/p2-thumb.webp',
    medium: 'https://cdn.example/p2-med.webp',
    large: 'https://cdn.example/p2-large.webp',
  },
  width: 1000,
  height: 800,
  credit: null,
  reviewId: 'rev-other',
};

const PLACE_DETAIL = {
  id: 'place-1',
  name: 'Fort Aguada',
  location: { lat: 15.492, lng: 73.773 },
  locality: 'Candolim',
  categories: [
    { id: 'cat-1', slug: 'fort', name: 'Fort', groupId: 'grp-hist', groupName: 'Historical' },
  ],
  rating: {
    travelbuddy: { average: 4.6, count: 82 },
    external: { average: 4.4, count: 3912, source: 'curated', asOf: '2026-11-01' },
  },
  thumbnailUrl: 'https://cdn.example/p1-thumb.webp',
  description: '17th-century Portuguese fort overlooking the Arabian Sea.',
  address: 'Fort Road, Sinquerim, Candolim',
  openingHours: {
    periods: [{ day: new Date().getDay(), opens: '09:30', closes: '17:30' }],
  },
  interests: [{ id: 'int-fort', slug: 'fort', name: 'Historical Site', groupId: 'grp-hist' }],
  photos: [PHOTO_1],
};

const OTHER_REVIEW = {
  id: 'rev-other',
  placeId: 'place-1',
  author: {
    id: 'user-2',
    username: 'priya_trails',
    displayName: 'Priya S.',
    avatarUrl: null,
  },
  rating: 5,
  body: 'Go near sunset. The lighthouse view is worth it.',
  photos: [],
  createdAt: '2026-11-10T10:00:00Z',
  updatedAt: '2026-11-10T10:00:00Z',
  isMine: false,
};

const MY_REVIEW = {
  id: 'rev-mine',
  placeId: 'place-1',
  author: {
    id: 'user-me',
    username: 'roydon',
    displayName: 'Roydon',
    avatarUrl: null,
  },
  rating: 4,
  body: 'Hot by noon, so carry water.',
  photos: [],
  createdAt: '2026-11-23T10:00:00Z',
  updatedAt: '2026-11-23T10:00:00Z',
  isMine: true,
};

function renderPlaceDetails(placeId = 'place-1') {
  return render(
    <>
      <SvgDefs />
      <ToastProvider>
        <AuthProvider>
          <PlaceDetailsView placeId={placeId} />
        </AuthProvider>
      </ToastProvider>
    </>,
  );
}

describe('PlaceDetailsView (/places/[placeId]) (FR-011..013, FR-045, FR-088..095, FR-106, AC-018)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAuthSession();
    mockPush.mockReset();
    mockBack.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('renders separate TravelBuddy vs External ratings, photos lightbox, review sort, report, delete, and Add to trip flow', async () => {
    const user = userEvent.setup();
    let reviewsList = [OTHER_REVIEW, MY_REVIEW];
    let savedVersion = 2;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh' && init?.method === 'POST') {
        return new Response(JSON.stringify({ accessToken: 'jwt-1', expiresInS: 900 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me') {
        return new Response(JSON.stringify(MOCK_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/places/place-1') {
        return new Response(JSON.stringify(PLACE_DETAIL), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/place-1/photos')) {
        if (url.includes('cursor=ph-2')) {
          return new Response(JSON.stringify({ items: [PHOTO_2], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ items: [PHOTO_1], nextCursor: 'ph-2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/place-1/reviews')) {
        if (url.includes('sort=rating_desc')) {
          return new Response(JSON.stringify({ items: [OTHER_REVIEW], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ items: reviewsList, nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/reviews/rev-other/report' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body.reason).toBe('spam');
        return new Response(null, { status: 202 });
      }
      if (url === '/v1/reviews/rev-mine' && init?.method === 'DELETE') {
        reviewsList = [OTHER_REVIEW];
        return new Response(null, { status: 204 });
      }
      if (url === '/v1/itineraries?limit=20') {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'itin-1',
                title: 'North Goa Weekend',
                startDate: '2026-12-01',
                dayCount: 2,
                stopCount: 3,
                updatedAt: '2026-11-26T00:00:00Z',
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/itineraries/itin-1' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            id: 'itin-1',
            version: savedVersion,
            title: 'North Goa Weekend',
            start: { lat: 15.49, lng: 73.82, label: 'Panaji' },
            startDate: '2026-12-01',
            radiusM: 20000,
            picks: [{ groupId: 'grp-hist', interestIds: [] }],
            days: [
              { dayNo: 1, date: '2026-12-01', stops: [] },
              { dayNo: 2, date: '2026-12-02', stops: [] },
            ],
            createdAt: '2026-11-26T00:00:00Z',
            updatedAt: '2026-11-26T00:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/itineraries/itin-1' && init?.method === 'PUT') {
        expect(new Headers(init.headers).get('If-Match')).toBe('2');
        savedVersion = 3;
        return new Response(
          JSON.stringify({
            id: 'itin-1',
            version: 3,
            title: 'North Goa Weekend',
            start: { lat: 15.49, lng: 73.82, label: 'Panaji' },
            startDate: '2026-12-01',
            radiusM: 20000,
            picks: [{ groupId: 'grp-hist', interestIds: [] }],
            days: [
              { dayNo: 1, date: '2026-12-01', stops: [] },
              { dayNo: 2, date: '2026-12-02', stops: [] },
            ],
            createdAt: '2026-11-26T00:00:00Z',
            updatedAt: '2026-11-26T00:05:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url} (${init?.method ?? 'GET'})`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderPlaceDetails('place-1');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Fort Aguada' })).toBeInTheDocument();
    });

    // Separate TravelBuddy vs External rating cards (FR-094, BR-016, AC-018)
    expect(screen.getByText('TravelBuddy rating')).toBeInTheDocument();
    expect(screen.getByText('4.6')).toBeInTheDocument();
    expect(screen.getByText('External rating')).toBeInTheDocument();
    expect(screen.getByText('3,912 ratings')).toBeInTheDocument();
    expect(screen.getByText('Supplied with place data')).toBeInTheDocument();

    // Author identity & isMine controls (FR-088, FR-095, FR-106)
    expect(screen.getByText('Priya S.')).toBeInTheDocument();
    expect(screen.getByText(/@priya_trails/)).toBeInTheDocument();
    expect(screen.getByText('You')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edit review' })).toHaveAttribute(
      'href',
      '/places/place-1/review?reviewId=rev-mine',
    );

    // Photo lightbox & pagination (FR-089)
    await user.click(screen.getByRole('button', { name: 'See all' }));
    expect(screen.getByRole('dialog', { name: 'Place photo gallery' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => {
      expect(screen.getByText(/1 of 2/)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Close photo viewer' }));

    // Report another user's review (OI-010)
    await user.click(screen.getByRole('button', { name: 'Report review by Priya S.' }));
    expect(screen.getByRole('dialog', { name: 'Report review' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Submit report' }));
    await waitFor(() => {
      expect(screen.getByText('Thanks — your report has been submitted for review.')).toBeInTheDocument();
    });

    // Delete own review with confirmation (FR-091, AC-016)
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('dialog', { name: 'Delete review confirmation' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete review' }));
    await waitFor(() => {
      expect(screen.queryByTestId('review-card-rev-mine')).not.toBeInTheDocument();
    });

    // Sort reviews
    await user.click(screen.getByRole('button', { name: 'Highest' }));
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('sort=rating_desc'),
        expect.anything(),
      );
    });

    // Add to trip (FR-045)
    await user.click(screen.getByRole('button', { name: 'Add to trip' }));
    await waitFor(() => {
      expect(screen.getByText('North Goa Weekend')).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /North Goa Weekend/ }));
    await waitFor(() => {
      expect(screen.getByText(/Day 2 · 2026-12-02/)).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /Day 2 · 2026-12-02/ }));
    await user.click(screen.getByRole('button', { name: 'Add to Day 2' }));

    await waitFor(() => {
      expect(
        screen.getByText('Added Fort Aguada to Day 2 of North Goa Weekend.'),
      ).toBeInTheDocument();
    });
  });

  it('renders 404 not_found screen cleanly for inactive or missing places', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') return new Response(null, { status: 401 });
      if (url === '/v1/places/missing-id') {
        return new Response(
          JSON.stringify({
            type: 'https://api.travelbuddy.example/problems/not_found',
            title: 'Not found',
            status: 404,
            code: 'not_found',
            detail: 'Place not found',
            requestId: 'req_404',
          }),
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return new Response(JSON.stringify({ items: [], nextCursor: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderPlaceDetails('missing-id');

    await waitFor(() => {
      expect(
        screen.getByText('This place could not be found or is no longer active in TravelBuddy.'),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Back to Explore' })).toHaveAttribute('href', '/explore');
  });
});
