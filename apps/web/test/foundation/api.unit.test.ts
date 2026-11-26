import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  api,
  ApiError,
  clearAuthSession,
  getAccessToken,
  setAccessToken,
  setOnSessionExpired,
} from '@/lib/api';

describe('src/lib/api.ts (§2.4, §2.5)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAuthSession();
    setOnSessionExpired(null);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('sends credentials: include and attaches Authorization Bearer header when token is in memory', async () => {
    setAccessToken('token-1');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'u1',
          email: 'a@example.com',
          username: 'roydon',
          displayName: 'Roydon',
          avatarUrl: null,
          providers: ['password'],
          createdAt: '2026-11-26T00:00:00Z',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const me = await api.me.get();
    expect(me.username).toBe('roydon');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/me');
    expect(init.credentials).toBe('include');
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer token-1');
  });

  it('deduplicates concurrent 401 refreshes (single-flight) and replays failed requests', async () => {
    setAccessToken('expired-token');
    let refreshCount = 0;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const authHeader = new Headers(init?.headers).get('Authorization');

      if (url === '/v1/auth/refresh') {
        refreshCount += 1;
        expect(init?.credentials).toBe('include');
        return new Response(
          JSON.stringify({ accessToken: 'fresh-token', expiresInS: 900 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (authHeader === 'Bearer expired-token') {
        return new Response(
          JSON.stringify({
            type: 'https://api.travelbuddy.example/problems/token_expired',
            title: 'Token expired',
            status: 401,
            code: 'token_expired',
            detail: 'Access token expired',
            requestId: 'req_1',
          }),
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }

      return new Response(
        JSON.stringify({ items: [], nextCursor: null }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const [itins, trips] = await Promise.all([
      api.itineraries.list(),
      api.liveTrips.list(),
    ]);

    expect(itins.items).toEqual([]);
    expect(trips.items).toEqual([]);
    expect(refreshCount).toBe(1);
    expect(getAccessToken()).toBe('fresh-token');
  });

  it('clears session and fires onSessionExpired when refresh returns token_reuse_detected', async () => {
    setAccessToken('stale-token');
    const onExpired = vi.fn();
    setOnSessionExpired(onExpired);

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(
          JSON.stringify({
            type: 'https://api.travelbuddy.example/problems/token_reuse_detected',
            title: 'Token reuse detected',
            status: 401,
            code: 'token_reuse_detected',
            detail: 'Refresh token already rotated',
            requestId: 'req_2',
          }),
          { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      return new Response(
        JSON.stringify({
          type: 'https://api.travelbuddy.example/problems/token_expired',
          title: 'Token expired',
          status: 401,
          code: 'token_expired',
          detail: 'Expired',
          requestId: 'req_1',
        }),
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await expect(api.me.get()).rejects.toBeInstanceOf(ApiError);
    expect(getAccessToken()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('normalizes RFC 9457 ProblemDetails errors including validation errors and version_conflict latest', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          type: 'https://api.travelbuddy.example/problems/version_conflict',
          title: 'Version conflict',
          status: 409,
          code: 'version_conflict',
          detail: 'Expected version 2, got 3',
          requestId: 'req_99',
          latest: { id: 'trip-1', version: 3 },
        }),
        { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let caught: unknown;
    try {
      await api.liveTrips.markStop('trip-1', 'stop-1', {
        status: 'visited',
        expectedVersion: 2,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ApiError);
    const apiErr = caught as ApiError;
    expect(apiErr.status).toBe(409);
    expect(apiErr.code).toBe('version_conflict');
    expect(apiErr.requestId).toBe('req_99');
    expect((apiErr.latest as { version: number }).version).toBe(3);
  });

  it('sends coordinates in POST body rather than query strings for directions (NFR-031)', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          distanceM: 5400,
          durationS: 720,
          source: 'road',
          geometry: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await api.routes.directions({ lat: 15.49, lng: 73.82 }, { lat: 15.5, lng: 73.77 });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/v1/routes/directions');
    expect(url).not.toContain('lat');
    expect(url).not.toContain('lng');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      origin: { lat: 15.49, lng: 73.82 },
      destination: { lat: 15.5, lng: 73.77 },
    });
  });
});
