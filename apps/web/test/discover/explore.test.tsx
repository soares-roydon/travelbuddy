import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import { clearAuthSession } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, back: vi.fn() }),
  usePathname: () => '/explore',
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

vi.mock('react-map-gl/maplibre', () => ({
  default: ({ children }: { children?: React.ReactNode }) => (
    <div data-testid="mock-maplibre">{children}</div>
  ),
  Marker: ({
    children,
    onClick,
  }: {
    children?: React.ReactNode;
    onClick?: (e: { originalEvent: { stopPropagation: () => void } }) => void;
  }) => (
    <div
      data-testid="mock-marker"
      onClick={() => onClick?.({ originalEvent: { stopPropagation: () => undefined } })}
    >
      {children}
    </div>
  ),
  Source: ({ id, children }: { id: string; children?: React.ReactNode }) => (
    <div data-testid={`mock-source-${id}`}>{children}</div>
  ),
  Layer: ({ id }: { id: string }) => <div data-testid={`mock-layer-${id}`} />,
  NavigationControl: () => <div data-testid="mock-nav-control" />,
}));

import { ExploreView } from '@/features/discover/ExploreView';

const TAXONOMY = {
  groups: [
    {
      id: 'grp-hist',
      slug: 'historical',
      name: 'Historical',
      interests: [
        { id: 'int-fort', slug: 'fort', name: 'Fort', groupId: 'grp-hist' },
      ],
    },
    {
      id: 'grp-nature',
      slug: 'nature',
      name: 'Nature',
      interests: [
        { id: 'int-beach', slug: 'beach', name: 'Beach', groupId: 'grp-nature' },
      ],
    },
  ],
};

const FORT_AGUADA = {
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
  thumbnailUrl: null,
};

const REIS_MAGOS = {
  id: 'place-2',
  name: 'Reis Magos Fort',
  location: { lat: 15.498, lng: 73.81 },
  locality: 'Verem',
  categories: [
    { id: 'cat-1', slug: 'fort', name: 'Fort', groupId: 'grp-hist', groupName: 'Historical' },
  ],
  rating: {
    travelbuddy: { average: 4.5, count: 57 },
    external: { average: 4.5, count: 1200, source: 'curated', asOf: '2026-11-01' },
  },
  thumbnailUrl: null,
};

const BAGA_BEACH = {
  id: 'place-3',
  name: 'Baga Beach',
  location: { lat: 15.555, lng: 73.751 },
  locality: 'Baga',
  categories: [
    { id: 'cat-2', slug: 'beach', name: 'Beach', groupId: 'grp-nature', groupName: 'Nature' },
  ],
  rating: {
    travelbuddy: { average: 4.3, count: 140 },
    external: null,
  },
  thumbnailUrl: null,
};

function renderExplore() {
  return render(
    <>
      <SvgDefs />
      <ToastProvider>
        <AuthProvider>
          <ExploreView />
        </AuthProvider>
      </ToastProvider>
    </>,
  );
}

describe('ExploreView (/explore) (FR-008..025, FR-052..060, AC-002)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAuthSession();
    localStorage.clear();
    sessionStorage.clear();
    mockPush.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('loads taxonomy, map rating pins, places list, and supports category filter + Map/List toggle + pagination', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/taxonomy') {
        return new Response(JSON.stringify(TAXONOMY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/markers')) {
        const isHist = url.includes('groupId=grp-hist');
        return new Response(
          JSON.stringify({
            items: isHist
              ? [{ id: 'place-1', name: 'Fort Aguada', location: FORT_AGUADA.location, groupId: 'grp-hist' }]
              : [
                  { id: 'place-1', name: 'Fort Aguada', location: FORT_AGUADA.location, groupId: 'grp-hist' },
                  { id: 'place-2', name: 'Reis Magos Fort', location: REIS_MAGOS.location, groupId: 'grp-hist' },
                ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/v1/places')) {
        if (url.includes('cursor=page-2')) {
          return new Response(
            JSON.stringify({ items: [BAGA_BEACH], nextCursor: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('groupId=grp-hist')) {
          return new Response(
            JSON.stringify({ items: [FORT_AGUADA], nextCursor: null }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ items: [FORT_AGUADA, REIS_MAGOS], nextCursor: 'page-2' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderExplore();

    await waitFor(() => {
      expect(screen.getAllByText('Fort Aguada').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Reis Magos Fort').length).toBeGreaterThan(0);
    });

    // Map rating pills show merged rating (★ 4.4 for Fort Aguada)
    expect(screen.getByRole('button', { name: '★ 4.4' })).toBeInTheDocument();

    // Load more cursor pagination (NFR-022)
    await user.click(screen.getByRole('button', { name: 'Load more places' }));
    await waitFor(() => {
      expect(screen.getByText('Baga Beach')).toBeInTheDocument();
    });

    // Category chip filters places & markers
    await user.click(screen.getByRole('button', { name: 'Historical' }));
    await waitFor(() => {
      expect(screen.queryByText('Baga Beach')).not.toBeInTheDocument();
    });
    expect(screen.getAllByText('Fort Aguada').length).toBeGreaterThan(0);

    // Toggle to List mode
    await user.click(screen.getByRole('tab', { name: 'List' }));
    expect(screen.queryByTestId('mock-maplibre')).not.toBeInTheDocument();
    expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
  });

  it('supports search query and clear filters on empty state, plus transient GPS locate without Web Storage persistence (BR-019, NFR-031, NFR-032)', async () => {
    const user = userEvent.setup();
    const getCurrentPositionMock = vi.fn((success: PositionCallback) => {
      success({
        coords: {
          latitude: 15.5123,
          longitude: 73.7654,
          accuracy: 12,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        } as GeolocationCoordinates,
        timestamp: Date.now(),
      } as GeolocationPosition);
    });
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: getCurrentPositionMock },
    });

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') return new Response(null, { status: 401 });
      if (url === '/v1/taxonomy') {
        return new Response(JSON.stringify(TAXONOMY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/markers')) {
        return new Response(JSON.stringify({ items: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places')) {
        if (url.includes('q=nonexistent')) {
          return new Response(JSON.stringify({ items: [], nextCursor: null }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('near=15.5123')) {
          return new Response(
            JSON.stringify({
              items: [{ ...FORT_AGUADA, straightLineM: 840 }],
              nextCursor: null,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ items: [FORT_AGUADA], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderExplore();

    await waitFor(() => {
      expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
    });

    // Search for nonexistent place -> empty state -> Clear filters
    const searchInput = screen.getByRole('searchbox', { name: 'Search places' });
    await user.type(searchInput, 'nonexistent{Enter}');

    await waitFor(() => {
      expect(screen.getByText('No Goa places matched this area or filter.')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => {
      expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
    });

    // Locate me triggers transient near query and never writes to storage
    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    await waitFor(() => {
      expect(screen.getByText('Near you')).toBeInTheDocument();
      expect(screen.getByText(/840 m/)).toBeInTheDocument();
    });

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('handles 400 invalid_bbox and geolocation permission denial gracefully', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        getCurrentPosition: (_s: PositionCallback, error: PositionErrorCallback) =>
          error({ code: 1, message: 'Denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError),
      },
    });

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') return new Response(null, { status: 401 });
      if (url === '/v1/taxonomy') {
        return new Response(JSON.stringify(TAXONOMY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/markers')) {
        return new Response(
          JSON.stringify({
            type: 'https://api.travelbuddy.example/problems/invalid_bbox',
            title: 'Invalid bbox',
            status: 400,
            code: 'invalid_bbox',
            detail: 'Bbox too large',
            requestId: 'req_1',
          }),
          { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      if (url.startsWith('/v1/places')) {
        return new Response(JSON.stringify({ items: [FORT_AGUADA], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderExplore();

    await waitFor(() => {
      expect(
        screen.getByText('Map area is too wide or invalid. Zoom in to load places.'),
      ).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Use my location' }));
    await waitFor(() => {
      expect(
        screen.getAllByText('Location permission denied. Pan the map or search by name instead.').length,
      ).toBeGreaterThan(0);
    });
  });

  it('allows dragging or stepping the places sheet between peek, half, and full and restores half on marker tap', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') return new Response(null, { status: 401 });
      if (url === '/v1/taxonomy') {
        return new Response(JSON.stringify(TAXONOMY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/markers')) {
        return new Response(
          JSON.stringify({
            items: [{ id: 'place-1', name: 'Fort Aguada', location: FORT_AGUADA.location, groupId: 'grp-hist' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/v1/places')) {
        return new Response(JSON.stringify({ items: [FORT_AGUADA], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const { container } = renderExplore();
    await waitFor(() => {
      expect(screen.getAllByText('Fort Aguada').length).toBeGreaterThan(0);
    });

    const sheet = container.querySelector('[data-sheet-snap]') as HTMLElement;
    const handle = screen.getByRole('button', { name: 'Drag places sheet' });
    expect(sheet).toHaveAttribute('data-sheet-snap', 'peek');

    // Step up to half and full, then back down to peek
    handle.focus();
    await user.keyboard('{ArrowUp}');
    expect(sheet).toHaveAttribute('data-sheet-snap', 'half');
    await user.keyboard('{ArrowUp}');
    expect(sheet).toHaveAttribute('data-sheet-snap', 'full');
    await user.keyboard('{ArrowDown}');
    expect(sheet).toHaveAttribute('data-sheet-snap', 'half');
    await user.keyboard('{ArrowDown}');
    expect(sheet).toHaveAttribute('data-sheet-snap', 'peek');

    // Tapping a map pin while in peek promotes sheet back to half
    await user.click(screen.getByRole('button', { name: '★ 4.4' }));
    expect(sheet).toHaveAttribute('data-sheet-snap', 'half');
  });
});
