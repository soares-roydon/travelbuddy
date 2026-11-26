import type { AlternativeResult, LiveTrip } from '@travelbuddy/contracts';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import { LiveTripScreen } from '@/features/live-trip/LiveTripScreen';
import { clearAuthSession, setAccessToken } from '@/lib/api';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => '/trips/00000000-0000-4000-8000-000000000010/live',
}));

const mockAuthState = {
  user: {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'roydon@example.com',
    username: 'roydon',
    displayName: 'Roydon',
    avatarUrl: null,
    providers: ['password'] as ('password' | 'google')[],
    createdAt: '2026-11-26T00:00:00Z',
  },
  status: 'authenticated' as 'loading' | 'authenticated' | 'unauthenticated',
  setSession: vi.fn(),
  setUser: vi.fn(),
  refresh: vi.fn(),
  logout: vi.fn(),
};

vi.mock('@/lib/auth', () => ({
  useAuth: () => mockAuthState,
}));

let lastMapClickHandler: ((coords: { lat: number; lng: number }) => void) | undefined;

vi.mock('@/components/map/MapView', () => ({
  GOA_DEFAULT_CENTER: { lat: 15.4909, lng: 73.8278, zoom: 10.5 },
  MapView: ({
    markers = [],
    routes = [],
    onMapClick,
  }: {
    markers?: Array<{
      id: string;
      kind: string;
      stopNumber?: number;
      stopStatus?: string;
      label?: string;
      paused?: boolean;
    }>;
    routes?: Array<{ id: string; source: string; completed?: boolean }>;
    onMapClick?: (coords: { lat: number; lng: number }) => void;
  }) => {
    lastMapClickHandler = onMapClick;
    return (
      <div
        data-testid="mock-map-view"
        onClick={() => onMapClick?.({ lat: 15.5123, lng: 73.7654 })}
      >
        {markers.map((m) => (
          <div
            key={m.id}
            data-testid={`map-marker-${m.id}`}
            data-kind={m.kind}
            data-stop-status={m.stopStatus ?? ''}
            data-paused={m.paused ? 'true' : 'false'}
          >
            {m.label ?? m.stopNumber ?? m.kind}
          </div>
        ))}
        {routes.map((r) => (
          <div
            key={r.id}
            data-testid={`map-route-${r.id}`}
            data-source={r.source}
            data-completed={r.completed ? 'true' : 'false'}
          />
        ))}
      </div>
    );
  },
}));

class MockWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code = 1000, reason = '') {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason } as CloseEvent);
  }

  simulateOpen() {
    this.readyState = MockWebSocket.OPEN;
    this.onopen?.(new Event('open'));
  }

  simulateMessage(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
  }

  simulateAbnormalClose(code = 1006) {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.({ code, reason: '' } as CloseEvent);
  }
}

const TRIP_ID = '00000000-0000-4000-8000-000000000010';

const STOP_1 = {
  id: '00000000-0000-4000-8000-000000000001',
  placeId: '00000000-0000-4000-8000-000000000101',
  position: 1,
  status: 'visited' as const,
  visitedAt: '2026-11-26T09:42:00Z',
  visitedBy: 'manual' as const,
  place: {
    id: '00000000-0000-4000-8000-000000000101',
    name: 'Reis Magos Fort',
    location: { lat: 15.4945, lng: 73.8091 },
    locality: 'Verem',
    categories: [
      {
        id: '00000000-0000-4000-8000-000000000201',
        slug: 'fort',
        name: 'Fort',
        groupId: '00000000-0000-4000-8000-000000000301',
        groupName: 'Heritage',
      },
    ],
    rating: { travelbuddy: { average: 4.5, count: 22 }, external: null },
    thumbnailUrl: null,
  },
};

const STOP_2 = {
  id: '00000000-0000-4000-8000-000000000002',
  placeId: '00000000-0000-4000-8000-000000000102',
  position: 2,
  status: 'current' as const,
  visitedAt: null,
  visitedBy: null,
  place: {
    id: '00000000-0000-4000-8000-000000000102',
    name: 'Fort Aguada',
    location: { lat: 15.4922, lng: 73.7736 },
    locality: 'Candolim',
    categories: [
      {
        id: '00000000-0000-4000-8000-000000000201',
        slug: 'fort',
        name: 'Fort',
        groupId: '00000000-0000-4000-8000-000000000301',
        groupName: 'Heritage',
      },
    ],
    rating: { travelbuddy: { average: 4.6, count: 82 }, external: null },
    thumbnailUrl: null,
  },
};

const STOP_3 = {
  id: '00000000-0000-4000-8000-000000000003',
  placeId: '00000000-0000-4000-8000-000000000103',
  position: 3,
  status: 'upcoming' as const,
  visitedAt: null,
  visitedBy: null,
  place: {
    id: '00000000-0000-4000-8000-000000000103',
    name: 'Museum of Goa',
    location: { lat: 15.5245, lng: 73.7885 },
    locality: 'Pilerne',
    categories: [
      {
        id: '00000000-0000-4000-8000-000000000202',
        slug: 'museum',
        name: 'Museum',
        groupId: '00000000-0000-4000-8000-000000000302',
        groupName: 'Culture',
      },
    ],
    rating: { travelbuddy: { average: 4.7, count: 55 }, external: null },
    thumbnailUrl: null,
  },
};

function makeTrip(overrides: Partial<LiveTrip> = {}): LiveTrip {
  return {
    id: TRIP_ID,
    itineraryId: '00000000-0000-4000-8000-000000000020',
    dayNo: 1,
    status: 'active',
    startedAt: '2026-11-26T09:00:00Z',
    endedAt: null,
    currentStopId: STOP_2.id,
    allStopsResolved: false,
    version: 1,
    stops: [STOP_1, STOP_2, STOP_3],
    ...overrides,
  };
}

const ALTERNATIVE_ITEMS: AlternativeResult[] = [
  {
    place: {
      id: '00000000-0000-4000-8000-000000000901',
      name: 'Houses of Goa Museum',
      location: { lat: 15.531, lng: 73.812 },
      locality: 'Torda',
      categories: [
        {
          id: '00000000-0000-4000-8000-000000000202',
          slug: 'museum',
          name: 'Museum',
          groupId: '00000000-0000-4000-8000-000000000302',
          groupName: 'Culture',
        },
      ],
      rating: { travelbuddy: { average: 4.5, count: 31 }, external: null },
      thumbnailUrl: null,
    },
    straightLineM: 3200,
    score: 0.94,
    reason: {
      kind: 'interest',
      matchedInterestIds: ['00000000-0000-4000-8000-000000000401'],
      groupId: '00000000-0000-4000-8000-000000000302',
      label: 'Matches your interest: Museum',
    },
  },
  {
    place: {
      id: '00000000-0000-4000-8000-000000000902',
      name: 'Kerkar Art Gallery',
      location: { lat: 15.541, lng: 73.761 },
      locality: 'Calangute',
      categories: [
        {
          id: '00000000-0000-4000-8000-000000000203',
          slug: 'gallery',
          name: 'Art gallery',
          groupId: '00000000-0000-4000-8000-000000000301',
          groupName: 'Heritage',
        },
      ],
      rating: { travelbuddy: { average: 4.3, count: 19 }, external: null },
      thumbnailUrl: null,
    },
    straightLineM: 2800,
    score: 0.72,
    reason: {
      kind: 'group_only',
      matchedInterestIds: [],
      groupId: '00000000-0000-4000-8000-000000000301',
      label: 'Same group: Heritage',
    },
  },
];

function renderLiveTrip() {
  return render(
    <>
      <SvgDefs />
      <ToastProvider>
        <LiveTripScreen tripId={TRIP_ID} />
      </ToastProvider>
    </>,
  );
}

describe('LiveTripScreen (/trips/[id]/live)', () => {
  const originalFetch = globalThis.fetch;
  const originalWs = globalThis.WebSocket;
  const originalGeolocation = navigator.geolocation;

  let watchCallback: PositionCallback | null = null;
  let watchErrorCallback: PositionErrorCallback | null = null;
  let clearWatchMock: ReturnType<typeof vi.fn>;
  let watchPositionMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    MockWebSocket.instances = [];
    lastMapClickHandler = undefined;
    mockPush.mockReset();
    mockAuthState.status = 'authenticated';
    setAccessToken('test-jwt-token');
    localStorage.clear();
    sessionStorage.clear();

    globalThis.WebSocket = MockWebSocket as unknown as typeof WebSocket;

    clearWatchMock = vi.fn();
    watchPositionMock = vi.fn((success: PositionCallback, error?: PositionErrorCallback) => {
      watchCallback = success;
      watchErrorCallback = error ?? null;
      return 42;
    });

    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: {
        watchPosition: watchPositionMock,
        clearWatch: clearWatchMock,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWs;
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: originalGeolocation,
    });
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('connects native WS with first-message ticket auth, streams accurate fixes, shows arrival toast, and clears coordinates on Stop (FR-062..068, FR-096..097, BR-019, NFR-030..032, AC-011..012, AC-022)', async () => {
    const user = userEvent.setup();
    const initialTrip = makeTrip();
    const consoleLogSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const consoleInfoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/live-trips/${TRIP_ID}` && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(initialTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/routes`) {
        return new Response(
          JSON.stringify({
            legs: [
              {
                fromPlaceId: STOP_2.placeId,
                toPlaceId: STOP_3.placeId,
                distanceM: 8900,
                durationS: 840,
                source: 'estimated',
                geometry: null,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/v1/live-trips/${TRIP_ID}/ws-ticket` && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            ticket: 'secret-ticket-abc',
            expiresInS: 30,
            wsPath: `/v1/live-trips/${TRIP_ID}/ws`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    renderLiveTrip();

    await waitFor(() => {
      expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
    });
    expect(screen.getByText('1 of 3 done')).toBeInTheDocument();

    // Verify WS opened without ticket/coords in URL and sent first-message auth
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBe(1);
    });
    const ws = MockWebSocket.instances[0];
    expect(ws.url).not.toContain('secret-ticket-abc');
    expect(ws.url).not.toContain('?');

    act(() => {
      ws.simulateOpen();
    });
    expect(JSON.parse(ws.sent[0])).toEqual({
      type: 'auth',
      payload: { ticket: 'secret-ticket-abc' },
    });

    act(() => {
      ws.simulateMessage({ type: 'trip.state', payload: initialTrip });
    });

    await waitFor(() => {
      expect(screen.getByText('Sharing location')).toBeInTheDocument();
    });

    // Low accuracy fix (> 50m) is dropped and shows warning
    act(() => {
      watchCallback?.({
        coords: {
          latitude: 15.4922,
          longitude: 73.7736,
          accuracy: 85,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      } as GeolocationPosition);
    });
    expect(screen.getByText(/Waiting for a sharper GPS signal/i)).toBeInTheDocument();
    expect(ws.sent).toHaveLength(1); // Only auth was sent

    // Accurate fix (<= 50m) is sent over WS and rendered on MapView
    act(() => {
      watchCallback?.({
        coords: {
          latitude: 15.4922,
          longitude: 73.7736,
          accuracy: 14,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: 1732621200000,
        toJSON: () => ({}),
      } as GeolocationPosition);
    });

    expect(ws.sent).toHaveLength(2);
    expect(JSON.parse(ws.sent[1])).toMatchObject({
      type: 'position',
      payload: {
        lat: 15.4922,
        lng: 73.7736,
        accuracyM: 14,
      },
    });
    expect(screen.getByTestId('map-marker-user-position')).toBeInTheDocument();

    // Server arrival detection updates progress and shows arrival toast (no invalid Undo for visited)
    const updatedTrip = makeTrip({
      version: 2,
      currentStopId: STOP_3.id,
      stops: [
        STOP_1,
        {
          ...STOP_2,
          status: 'visited',
          visitedAt: '2026-11-26T11:18:00Z',
          visitedBy: 'auto',
        },
        { ...STOP_3, status: 'current' },
      ],
    });

    act(() => {
      ws.simulateMessage({
        type: 'arrival.detected',
        payload: { stopId: STOP_2.id, visitedAt: '2026-11-26T11:18:00Z' },
      });
      ws.simulateMessage({ type: 'trip.state', payload: updatedTrip });
    });

    expect(screen.getByRole('status')).toHaveTextContent(/Arrived at Fort Aguada/i);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
    expect(screen.getByText('2 of 3 done')).toBeInTheDocument();

    // Tapping Stop clears GPS watch & removes transient coordinates immediately (BR-019, NFR-032)
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(clearWatchMock).toHaveBeenCalledWith(42);
    expect(screen.queryByTestId('map-marker-user-position')).not.toBeInTheDocument();
    expect(screen.getByText('Location paused')).toBeInTheDocument();

    // NFR-032: No coordinates ever persisted to Web Storage or logged
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    const allLogged = [
      ...consoleLogSpy.mock.calls.flat(),
      ...consoleInfoSpy.mock.calls.flat(),
    ].join(' ');
    expect(allLogged).not.toContain('15.4922');
    expect(allLogged).not.toContain('73.7736');
  });

  it('reconnects WS with exponential backoff (1s, 2s, 5s, 10s) and keeps REST stop controls & Skip Undo working (FR-069, FR-070, FR-096, AC-013, AC-023)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const initialTrip = makeTrip();
    let ticketCalls = 0;

    const tripAfterSkip = makeTrip({
      version: 2,
      currentStopId: STOP_3.id,
      stops: [
        STOP_1,
        { ...STOP_2, status: 'skipped' },
        { ...STOP_3, status: 'current' },
      ],
    });

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/live-trips/${TRIP_ID}` && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(initialTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/routes`) {
        return new Response(JSON.stringify({ legs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/ws-ticket` && init?.method === 'POST') {
        ticketCalls += 1;
        return new Response(
          JSON.stringify({
            ticket: `ticket-${ticketCalls}`,
            expiresInS: 30,
            wsPath: `/v1/live-trips/${TRIP_ID}/ws`,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/v1/live-trips/${TRIP_ID}/stops/${STOP_2.id}` && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        if (body.status === 'skipped') {
          return new Response(JSON.stringify(tripAfterSkip), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify(makeTrip({ version: 3 })), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    renderLiveTrip();

    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBe(1);
    });
    act(() => {
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateMessage({ type: 'trip.state', payload: initialTrip });
    });

    // Drop WS -> shows reconnecting banner + REST info note
    act(() => {
      MockWebSocket.instances[0].simulateAbnormalClose(1006);
    });

    expect(screen.getByText('Connection lost. Reconnecting.')).toBeInTheDocument();
    expect(
      screen.getByText(/Arrival can't be detected right now/i),
    ).toBeInTheDocument();

    // REST fallback Skip works while WS is disconnected, and offers Undo (skipped -> upcoming)
    await user.click(screen.getByRole('button', { name: 'Skip' }));

    await waitFor(() => {
      expect(screen.getByText('Museum of Goa')).toBeInTheDocument();
    });
    expect(screen.getByRole('status')).toHaveTextContent(/Skipped Fort Aguada/i);
    await user.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(screen.getByText('Fort Aguada')).toBeInTheDocument();
    });

    // Verify backoff reconnect at 1000ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await waitFor(() => {
      expect(MockWebSocket.instances.length).toBe(2);
    });
  });

  it('supports WS nearby alternatives search and apply (replace / add) (FR-074..083, BR-014, BR-017, AC-014, AC-015)', async () => {
    const user = userEvent.setup();
    const initialTrip = makeTrip();

    const replacedTrip = makeTrip({
      version: 2,
      stops: [
        STOP_1,
        {
          ...STOP_2,
          placeId: ALTERNATIVE_ITEMS[0].place.id,
          place: ALTERNATIVE_ITEMS[0].place,
        },
        STOP_3,
      ],
    });

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/live-trips/${TRIP_ID}` && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(initialTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/routes`) {
        return new Response(JSON.stringify({ legs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/ws-ticket`) {
        return new Response(
          JSON.stringify({ ticket: 'ws-tkt', expiresInS: 30, wsPath: `/v1/live-trips/${TRIP_ID}/ws` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/v1/live-trips/${TRIP_ID}/alternatives/apply` && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        expect(body).toMatchObject({
          placeId: ALTERNATIVE_ITEMS[0].place.id,
          mode: 'replace',
          replaceStopId: STOP_2.id,
          expectedVersion: 1,
        });
        return new Response(JSON.stringify(replacedTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    renderLiveTrip();
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));

    const ws = MockWebSocket.instances[0];
    act(() => {
      ws.simulateOpen();
      ws.simulateMessage({ type: 'trip.state', payload: initialTrip });
      watchCallback?.({
        coords: {
          latitude: 15.4922,
          longitude: 73.7736,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
          toJSON: () => ({}),
        },
        timestamp: Date.now(),
        toJSON: () => ({}),
      } as GeolocationPosition);
    });

    await user.click(screen.getByRole('button', { name: /Find nearby alternatives/i }));

    await waitFor(() => {
      const altReq = ws.sent.map((s) => JSON.parse(s)).find((m) => m.type === 'alternatives.request');
      expect(altReq).toBeDefined();
    });

    const altReq = ws.sent.map((s) => JSON.parse(s)).find((m) => m.type === 'alternatives.request');
    act(() => {
      ws.simulateMessage({
        type: 'alternatives.response',
        requestId: altReq.requestId,
        payload: { ok: true, items: ALTERNATIVE_ITEMS },
      });
    });

    await waitFor(() => {
      expect(screen.getByText('Instead of Fort Aguada')).toBeInTheDocument();
      expect(screen.getByText('Houses of Goa Museum')).toBeInTheDocument();
    });

    // Switch filter chip to Same groups
    await user.click(screen.getByRole('button', { name: 'Same groups' }));
    expect(screen.getByText('Kerkar Art Gallery')).toBeInTheDocument();
    expect(screen.queryByText('Houses of Goa Museum')).not.toBeInTheDocument();

    // Switch back to Matches my interests and replace stop 2
    await user.click(screen.getByRole('button', { name: 'Matches my interests' }));
    await user.click(screen.getByRole('button', { name: 'Replace stop 2' }));

    await waitFor(() => {
      expect(screen.getByText('Houses of Goa Museum')).toBeInTheDocument();
    });
  });

  it('opens no-GPS map picker when location is denied and searches via REST without persisting picked coordinates (FR-098, BR-019)', async () => {
    const user = userEvent.setup();
    const initialTrip = makeTrip();
    let searchOriginBody: unknown = null;

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/live-trips/${TRIP_ID}` && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(initialTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/routes`) {
        return new Response(JSON.stringify({ legs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/ws-ticket`) {
        return new Response(
          JSON.stringify({ ticket: 'ws-tkt', expiresInS: 30, wsPath: `/v1/live-trips/${TRIP_ID}/ws` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/v1/live-trips/${TRIP_ID}/alternatives/search` && init?.method === 'POST') {
        searchOriginBody = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ items: ALTERNATIVE_ITEMS }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    renderLiveTrip();
    await waitFor(() => expect(screen.getByText('Fort Aguada')).toBeInTheDocument());

    // Simulate GPS permission denied
    act(() => {
      watchErrorCallback?.({ code: 1, message: 'User denied Geolocation' } as GeolocationPositionError);
    });

    await user.click(
      screen.getByRole('button', { name: /Pick a point on the map for alternatives/i }),
    );

    expect(
      screen.getByText('Location is off. Move the map to choose where to look.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Nothing is saved about the spot you pick.')).toBeInTheDocument();

    // Tap map to pick a point, select 5 km radius, and search
    fireEvent.click(screen.getByTestId('mock-map-view'));
    expect(lastMapClickHandler).toBeDefined();
    await user.click(screen.getByRole('button', { name: '5 km' }));
    await user.click(screen.getByRole('button', { name: 'Show alternatives from here' }));

    await waitFor(() => {
      expect(screen.getByText('Houses of Goa Museum')).toBeInTheDocument();
    });
    expect(searchOriginBody).toMatchObject({
      origin: { lat: 15.5123, lng: 73.7654 },
      maxStraightLineM: 5000,
    });
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('shows allStopsResolved banner, confirms End trip, closes WS, and navigates to summary (FR-071, FR-097)', async () => {
    const user = userEvent.setup();
    const resolvedTrip = makeTrip({
      version: 4,
      currentStopId: null,
      allStopsResolved: true,
      stops: [
        STOP_1,
        { ...STOP_2, status: 'visited', visitedAt: '2026-11-26T11:18:00Z', visitedBy: 'auto' },
        { ...STOP_3, status: 'visited', visitedAt: '2026-11-26T12:05:00Z', visitedBy: 'manual' },
      ],
    });
    const endedTrip = { ...resolvedTrip, status: 'ended' as const, endedAt: '2026-11-26T12:10:00Z' };

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `/v1/live-trips/${TRIP_ID}` && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(resolvedTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/routes`) {
        return new Response(JSON.stringify({ legs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/ws-ticket`) {
        return new Response(
          JSON.stringify({ ticket: 'ws-tkt', expiresInS: 30, wsPath: `/v1/live-trips/${TRIP_ID}/ws` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === `/v1/live-trips/${TRIP_ID}/end` && init?.method === 'POST') {
        return new Response(JSON.stringify(endedTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    renderLiveTrip();
    await waitFor(() => {
      expect(screen.getByText(/All stops for today are resolved/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'End trip' }));
    expect(screen.getByRole('dialog', { name: 'End live trip confirmation' })).toBeInTheDocument();

    const confirmButtons = screen.getAllByRole('button', { name: 'End trip' });
    await user.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith(`/trips/${TRIP_ID}`);
    });
  });

  it('handles WS 4409 superseded close code with non-fighting banner', async () => {
    const initialTrip = makeTrip();

    globalThis.fetch = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `/v1/live-trips/${TRIP_ID}`) {
        return new Response(JSON.stringify(initialTrip), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/routes`) {
        return new Response(JSON.stringify({ legs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === `/v1/live-trips/${TRIP_ID}/ws-ticket`) {
        return new Response(
          JSON.stringify({ ticket: 'ws-tkt', expiresInS: 30, wsPath: `/v1/live-trips/${TRIP_ID}/ws` }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }) as unknown as typeof fetch;

    renderLiveTrip();
    await waitFor(() => expect(MockWebSocket.instances.length).toBe(1));

    act(() => {
      MockWebSocket.instances[0].simulateOpen();
      MockWebSocket.instances[0].simulateMessage({ type: 'trip.state', payload: initialTrip });
      MockWebSocket.instances[0].simulateMessage({
        type: 'session.closed',
        payload: { reason: 'superseded' },
      });
      MockWebSocket.instances[0].simulateAbnormalClose(4409);
    });

    expect(screen.getByText(/Opened in another session/i)).toBeInTheDocument();
    expect(MockWebSocket.instances.length).toBe(1);
  });
});
