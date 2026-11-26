import { render, screen } from '@testing-library/react';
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
  RatingComparison,
  ReasonBadge,
  ToastProvider,
  useToast,
} from '@/components/ui';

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

import { MapView } from '@/components/map/MapView';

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
    expect(screen.getByText('TravelBuddy rating')).toBeInTheDocument();
    expect(screen.getByText('External rating')).toBeInTheDocument();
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
});
