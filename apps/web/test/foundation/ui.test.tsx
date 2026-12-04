import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BottomNav } from '@/components/shell/BottomNav';
import { MobileShell } from '@/components/shell/MobileShell';
import { SvgDefs } from '@/components/svg/SvgDefs';
import {
  AzulejoTile,
  BottomSheet,
  Button,
  Chip,
  Note,
  PlaceImage,
  RatingComparison,
  ReasonBadge,
  ToastProvider,
  useToast,
} from '@/components/ui';
import {
  computeSnapHeights,
  resolveSnapAfterDrag,
} from '@/components/ui/bottomSheetPhysics';

const mockUsePathname = vi.fn(() => '/trips');

vi.mock('next/navigation', () => ({
  usePathname: () => mockUsePathname(),
}));

vi.mock('react-map-gl/maplibre', () => ({
  default: ({
    mapStyle,
    children,
  }: {
    mapStyle: unknown;
    children?: React.ReactNode;
  }) => (
    <div data-testid="mock-maplibre" data-style={typeof mapStyle === 'string' ? mapStyle : 'object'}>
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

import {
  cleanBasemapStyle,
  MapView,
  resolveCategoryPinTheme,
  selectPromotedPlaceMarkerIds,
  selectVisiblePlaceMarkers,
} from '@/components/map/MapView';

function ToastTrigger() {
  const { showToast } = useToast();
  return (
    <Button
      onClick={() =>
        showToast({
          message: 'Arrived at Fort Aguada.',
          icon: 'check',
          tone: 'ok',
          actionLabel: 'Undo',
          onAction: () => undefined,
        })
      }
    >
      Trigger Toast
    </Button>
  );
}

describe('Foundation shell, UI primitives, and MapView', () => {
  it('renders MobileShell (430px max width) and 4-tab BottomNav on top-level routes including trailing slashes', () => {
    mockUsePathname.mockReturnValue('/trips/');
    render(
      <>
        <SvgDefs />
        <MobileShell>
          <main>Content</main>
          <BottomNav />
        </MobileShell>
      </>,
    );

    const explore = screen.getByRole('link', { name: 'Explore' });
    const plan = screen.getByRole('link', { name: 'Plan' });
    const trips = screen.getByRole('link', { name: 'Trips' });
    const profile = screen.getByRole('link', { name: 'Profile' });

    expect(explore).toHaveAttribute('href', '/explore');
    expect(plan).toHaveAttribute('href', '/plan');
    expect(trips).toHaveAttribute('href', '/trips');
    expect(profile).toHaveAttribute('href', '/profile');
    expect(trips).toHaveAttribute('aria-current', 'page');
  });

  it('hides BottomNav on nested subroutes (/profile/edit, /profile/password, /profile/delete, /trips/[id])', () => {
    for (const nestedPath of ['/profile/edit', '/profile/password', '/profile/delete', '/trips/trip-123']) {
      mockUsePathname.mockReturnValue(nestedPath);
      const { container, unmount } = render(<BottomNav />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });

  it('renders AzulejoTile states, RatingComparison (FR-094), ReasonBadge (FR-103), Note, Chip, and BottomSheet', () => {
    render(
      <>
        <AzulejoTile position={1} state="upcoming" />
        <AzulejoTile position={2} state="current" size="lg" />
        <AzulejoTile position={3} state="visited" />
        <AzulejoTile position={4} state="skipped" />
        <RatingComparison
          travelbuddy={{ average: 4.6, count: 82 }}
          external={{ average: 4.4, count: 3912, source: 'curated', asOf: '2026-11-01' }}
        />
        <ReasonBadge label="Matches your interest: Fort" kind="interest" />
        <ReasonBadge label="Any Historical place" kind="group_only" />
        <Note variant="warn">Connection lost. Reconnecting.</Note>
        <Chip active>Historical</Chip>
        <BottomSheet header={<h2>Near Candolim</h2>}>
          <div>Fort Aguada</div>
        </BottomSheet>
      </>,
    );

    expect(screen.getByLabelText('Stop 1: upcoming')).toHaveTextContent('1');
    expect(screen.getByLabelText('Stop 2: current')).toHaveTextContent('2');
    expect(screen.getByLabelText('Stop 3: visited')).toBeInTheDocument();
    expect(screen.getByLabelText('Stop 4: skipped')).toBeInTheDocument();
    expect(screen.getByText('Traveler rating')).toBeInTheDocument();
    expect(screen.getByText('4.4')).toBeInTheDocument();
    expect(screen.getByText('3,994 reviews')).toBeInTheDocument();
    expect(screen.getByText('Matches your interest: Fort')).toBeInTheDocument();
    expect(screen.getByText('Any Historical place')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Connection lost. Reconnecting.');
    expect(screen.getByRole('button', { name: 'Historical' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Near Candolim')).toBeInTheDocument();
  });

  it('shows and dismisses interactive Toasts via ToastProvider', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ToastTrigger />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger Toast' }));
    expect(screen.getByRole('status')).toHaveTextContent('Arrived at Fort Aguada.');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('configures MapView from NEXT_PUBLIC_MAP_STYLE_URL and renders markers and road vs estimated layers', () => {
    process.env.NEXT_PUBLIC_MAP_STYLE_URL = 'https://tiles.travelbuddy.test/style.json';

    render(
      <MapView
        markers={[
          { id: 'p1', lat: 15.492, lng: 73.773, kind: 'place', label: '★ 4.6', active: true },
          { id: 's1', lat: 15.498, lng: 73.81, kind: 'stop', stopNumber: 1, stopStatus: 'current' },
        ]}
        routes={[
          {
            id: 'leg-1',
            coordinates: [
              [73.773, 15.492],
              [73.81, 15.498],
            ],
            source: 'road',
          },
          {
            id: 'leg-2',
            coordinates: [
              [73.81, 15.498],
              [73.82, 15.52],
            ],
            source: 'estimated',
          },
        ]}
      />,
    );

    expect(screen.getByTestId('mock-maplibre')).toHaveAttribute(
      'data-style',
      'https://tiles.travelbuddy.test/style.json',
    );
    expect(screen.getAllByTestId('mock-marker')).toHaveLength(2);
    expect(screen.getByTestId('mock-source-tb-route-road')).toBeInTheDocument();
    expect(screen.getByTestId('mock-source-tb-route-estimated')).toBeInTheDocument();
  });

  it('renders docs/designs SVG scene fallback in PlaceImage when src is missing, placeholder, or fails to load', () => {
    const { container, rerender } = render(
      <>
        <SvgDefs />
        <PlaceImage src={null} alt="Fort Aguada" scene="fort" />
      </>,
    );
    expect(container.querySelector('use[href="#sc-fort"]')).toBeInTheDocument();

    rerender(
      <>
        <SvgDefs />
        <PlaceImage
          src="https://cdn.travelbuddy.example/curated/baga-beach/thumb.webp"
          alt="Baga Beach"
          scene="beach"
        />
      </>,
    );
    expect(container.querySelector('use[href="#sc-beach"]')).toBeInTheDocument();

    rerender(
      <>
        <SvgDefs />
        <PlaceImage
          src="http://localhost:9000/travelbuddy-media/missing.webp"
          alt="Basilica"
          scene="church"
        />
      </>,
    );
    const img = screen.getByRole('img', { name: 'Basilica' });
    fireEvent.error(img);
    expect(container.querySelector('use[href="#sc-church"]')).toBeInTheDocument();
  });

  it('shows non-colliding POIs as compact dots when zoomed out, culls overlapping pins, and promotes star pills when zoomed in', () => {
    const denseMarkers = [
      { id: 'top-rated', lat: 15.492, lng: 73.773, kind: 'place' as const, label: '★ 4.8', priority: 500 },
      { id: 'nearby-lower', lat: 15.4924, lng: 73.7734, kind: 'place' as const, label: '★ 4.1', priority: 410 },
      { id: 'far-place', lat: 15.555, lng: 73.751, kind: 'place' as const, label: '★ 4.5', priority: 450 },
      { id: 'selected-place', lat: 15.283, lng: 73.986, kind: 'place' as const, label: '★ 4.3', active: true },
    ];

    // Zoomed out (10.5): only active marker shows as pill; spaced anchors show as dots; overlapping lower-priority pin is culled
    const zoomedOut = selectPromotedPlaceMarkerIds(denseMarkers, 10.5);
    expect(zoomedOut.has('selected-place')).toBe(true);
    expect(zoomedOut.has('top-rated')).toBe(false);
    expect(zoomedOut.has('far-place')).toBe(false);

    const { unmount } = render(<MapView zoom={10.5} markers={denseMarkers} />);
    expect(screen.getByRole('button', { name: '★ 4.3' })).toHaveAttribute('data-marker-mode', 'pill');
    expect(screen.getByRole('button', { name: '★ 4.8' })).toHaveAttribute('data-marker-mode', 'dot');
    expect(screen.queryByRole('button', { name: '★ 4.1' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '★ 4.5' })).toHaveAttribute('data-marker-mode', 'dot');
    unmount();

    // Considerably zoomed in (13.5): distant + higher-priority POIs promote to star pills; closely colliding one stays dot
    const midZoom = selectPromotedPlaceMarkerIds(denseMarkers, 13.5);
    expect(midZoom.has('top-rated')).toBe(true);
    expect(midZoom.has('far-place')).toBe(true);
    expect(midZoom.has('nearby-lower')).toBe(false);

    // Deep zoom (17): collision clears and nearby POI also promotes to star pill
    const deepZoom = selectPromotedPlaceMarkerIds(denseMarkers, 17);
    expect(deepZoom.has('top-rated')).toBe(true);
    expect(deepZoom.has('nearby-lower')).toBe(true);
  });

  it('supports Google-Maps-style peek/half/full snapping via handle tap, keyboard, and pointer drag/fling', async () => {
    const heights = computeSnapHeights(640, 84);
    expect(heights.peek).toBe(84);
    expect(heights.half).toBe(358);
    expect(heights.full).toBe(632);

    expect(
      resolveSnapAfterDrag({
        currentHeight: 330,
        velocityPxPerMs: -0.6,
        heights,
        startSnap: 'half',
      }),
    ).toBe('full');

    expect(
      resolveSnapAfterDrag({
        currentHeight: 310,
        velocityPxPerMs: 0.7,
        heights,
        startSnap: 'half',
      }),
    ).toBe('peek');

    const user = userEvent.setup();
    const { container } = render(
      <BottomSheet
        draggable
        containerHeight={640}
        ariaLabel="Explore places sheet"
        header={<h2>Near Goa</h2>}
      >
        <div>Fort Aguada</div>
      </BottomSheet>,
    );

    const sheet = container.querySelector('[data-sheet-snap]') as HTMLElement;
    const handle = screen.getByRole('button', { name: 'Drag places sheet' });

    expect(sheet).toHaveAttribute('data-sheet-snap', 'half');

    // Click cycles half -> full -> half
    await user.click(handle);
    expect(sheet).toHaveAttribute('data-sheet-snap', 'full');

    // ArrowDown steps full -> half -> peek
    handle.focus();
    await user.keyboard('{ArrowDown}');
    expect(sheet).toHaveAttribute('data-sheet-snap', 'half');
    await user.keyboard('{ArrowDown}');
    expect(sheet).toHaveAttribute('data-sheet-snap', 'peek');

    // Pointer drag upward from peek -> full (dispatch MouseEvent because JSDOM lacks window.PointerEvent)
    fireEvent(
      handle,
      Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientY: 500, button: 0 }), {
        pointerId: 1,
        pointerType: 'touch',
      }),
    );
    fireEvent(
      window,
      Object.assign(new MouseEvent('pointermove', { bubbles: true, clientY: 120 }), {
        pointerId: 1,
      }),
    );
    expect(sheet).toHaveAttribute('data-sheet-dragging', 'true');
    fireEvent(
      window,
      Object.assign(new MouseEvent('pointerup', { bubbles: true, clientY: 120 }), {
        pointerId: 1,
      }),
    );
    expect(sheet).toHaveAttribute('data-sheet-snap', 'full');
  });

  it('strips noisy OSM POI layers in cleanBasemapStyle and renders category place icons in MapView', () => {
    const cleaned = cleanBasemapStyle({
      version: 8,
      sources: {},
      layers: [
        { id: 'background', type: 'background', paint: { 'background-color': '#eee' } },
        { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': '#00f' } },
        { id: 'road_minor', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: { 'line-color': '#eee' } },
        { id: 'road_casing', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: { 'line-color': '#ddd' } },
        { id: 'poi_label', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi' },
        { id: 'place_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', paint: { 'text-color': '#111' } },
      ],
    });

    expect(cleaned.layers.map((l) => l.id)).toEqual([
      'background',
      'water',
      'road_minor',
      'road_casing',
      'place_city',
    ]);
    expect((cleaned.layers[1] as { paint?: Record<string, unknown> }).paint?.['fill-color']).toBe('#00f');
    expect((cleaned.layers[2] as { paint?: Record<string, unknown> }).paint?.['line-color']).toBe('#FFFFFF');
    expect((cleaned.layers[3] as { paint?: Record<string, unknown> }).paint?.['line-color']).toBe('#7C8A9E');

    const darkCleaned = cleanBasemapStyle(
      {
        version: 8,
        sources: {},
        layers: [
          { id: 'background', type: 'background', paint: { 'background-color': '#fff' } },
          { id: 'water', type: 'fill', source: 'openmaptiles', 'source-layer': 'water', paint: { 'fill-color': '#00f' } },
          { id: 'highway_major_inner', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: { 'line-color': '#fff' } },
          { id: 'road_minor', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: { 'line-color': '#fff' } },
          { id: 'road_casing', type: 'line', source: 'openmaptiles', 'source-layer': 'transportation', paint: { 'line-color': '#eee' } },
          { id: 'place_city', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place', paint: { 'text-color': '#111' } },
        ],
      },
      'dark',
    );
    expect((darkCleaned.layers[0] as { paint?: Record<string, unknown> }).paint?.['background-color']).toBe('#14212C');
    expect((darkCleaned.layers[1] as { paint?: Record<string, unknown> }).paint?.['fill-color']).toBe('#0C2231');
    expect((darkCleaned.layers[2] as { paint?: Record<string, unknown> }).paint?.['line-color']).toBe('#D99B38');
    expect((darkCleaned.layers[3] as { paint?: Record<string, unknown> }).paint?.['line-color']).toBe('#3E5266');
    expect((darkCleaned.layers[4] as { paint?: Record<string, unknown> }).paint?.['line-color']).toBe('#0A131C');
    expect((darkCleaned.layers[5] as { paint?: Record<string, unknown> }).paint?.['text-color']).toBe('#F0F5FA');

    expect(resolveCategoryPinTheme('historical').glyph).toBe('fort');
    expect(resolveCategoryPinTheme('food').glyph).toBe('food');
    expect(resolveCategoryPinTheme('nature').glyph).toBe('nature');
    expect(resolveCategoryPinTheme('religious').glyph).toBe('religious');

    const { container } = render(
      <MapView
        zoom={14}
        markers={[
          {
            id: 'p-hist',
            lat: 15.492,
            lng: 73.773,
            kind: 'place',
            name: 'Fort Aguada',
            category: 'historical',
            label: '★ 4.6',
          },
          {
            id: 'p-food',
            lat: 15.555,
            lng: 73.751,
            kind: 'place',
            name: 'Gunpowder',
            category: 'food',
            label: '★ 4.5',
          },
        ]}
      />,
    );

    expect(container.querySelector('[data-category-glyph="fort"]')).toBeInTheDocument();
    expect(container.querySelector('[data-category-glyph="food"]')).toBeInTheDocument();
    expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
    expect(screen.getByText('Gunpowder')).toBeInTheDocument();
  });

  it('gates POI categories and density by zoom level with collision culling (Google-Maps-style)', () => {
    const denseLandmarks = Array.from({ length: 15 }, (_, idx) => ({
      id: `landmark-${idx}`,
      lat: 15.1 + idx * 0.06,
      lng: 73.8,
      kind: 'place' as const,
      name: `Fort ${idx}`,
      category: 'historical',
      priority: 300 - idx,
    }));
    const overlappingFood = {
      id: 'food-close',
      lat: 15.1,
      lng: 73.8001,
      kind: 'place' as const,
      name: 'Cafe Close',
      category: 'food',
      priority: 250,
    };
    const distantFood = {
      id: 'food-far',
      lat: 15.5,
      lng: 73.75,
      kind: 'place' as const,
      name: 'Beach Shack',
      category: 'food',
      priority: 240,
    };
    const all = [...denseLandmarks, overlappingFood, distantFood];

    // Macro zoom (10.5): hides local dining and caps landmarks to 8
    const macro = selectVisiblePlaceMarkers(all, 10.5);
    expect(macro.visibleIds.size).toBe(8);
    expect(macro.visibleIds.has('food-close')).toBe(false);
    expect(macro.visibleIds.has('food-far')).toBe(false);

    // Neighborhood zoom (14.5): unlocks non-overlapping dining while still culling same-spot collisions
    const neighborhood = selectVisiblePlaceMarkers(all, 14.5);
    expect(neighborhood.visibleIds.has('food-far')).toBe(true);
    expect(neighborhood.visibleIds.has('food-close')).toBe(false);

    // Explicit filter/search bypasses category zoom gate at macro zoom
    const filtered = selectVisiblePlaceMarkers([distantFood], 10.5, {
      ignoreCategoryZoomGate: true,
    });
    expect(filtered.visibleIds.has('food-far')).toBe(true);
  });
});
