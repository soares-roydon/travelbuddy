import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEstimatedRoutingAdapter,
  createOpenRouteServiceAdapter,
  routingPlugin,
} from '../../src/plugins/routing.js';
import { routeWithFallback } from '../../src/shared/routing-adapter.js';

describe('OpenRouteService routing adapter (unit, FR-037, FR-051, NFR-014)', () => {
  afterEach(() => {
    delete process.env.ORS_API_KEY;
    delete process.env.ROUTING_URL;
    delete process.env.ORS_PROFILE;
  });

  it('calls ORS v2 directions with [lng, lat] coordinates and returns road distance, duration, and geometry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          routes: [
            {
              summary: { distance: 8420.456, duration: 912.345 },
              geometry: 'uor_Hq|pc@_@iACe@M',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const adapter = createOpenRouteServiceAdapter({
      apiKey: 'test-ors-key',
      baseUrl: 'https://api.heigit.org/openrouteservice/',
      profile: 'driving-car',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const result = await adapter.directions(
      { lat: 15.492, lng: 73.7736 },
      { lat: 15.5553, lng: 73.7517 },
    );

    expect(result).toEqual({
      distanceM: 8420.46,
      durationS: 912.35,
      source: 'road',
      geometry: 'uor_Hq|pc@_@iACe@M',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.heigit.org/openrouteservice/v2/directions/driving-car');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'test-ors-key',
      'Content-Type': 'application/json',
    });
    expect(JSON.parse(String(init.body))).toEqual({
      coordinates: [
        [73.7736, 15.492],
        [73.7517, 15.5553],
      ],
    });
  });

  it('caches repeated routes and deduplicates concurrent in-flight calls without hitting ORS again', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const adapter = createOpenRouteServiceAdapter({
      apiKey: 'test-ors-key',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const origin = { lat: 15.492, lng: 73.7736 };
    const dest = { lat: 15.5553, lng: 73.7517 };

    const p1 = adapter.directions(origin, dest);
    const p2 = adapter.directions(origin, dest);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch(
      new Response(
        JSON.stringify({
          routes: [{ summary: { distance: 5100, duration: 600 }, geometry: 'poly123' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toEqual(r2);

    const r3 = await adapter.directions(origin, dest);
    expect(r3).toEqual(r1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('short-circuits identical coordinates without calling ORS', async () => {
    const fetchMock = vi.fn();
    const adapter = createOpenRouteServiceAdapter({
      apiKey: 'test-ors-key',
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    const res = await adapter.directions(
      { lat: 15.492, lng: 73.7736 },
      { lat: 15.492, lng: 73.7736 },
    );

    expect(res).toEqual({
      distanceM: 0,
      durationS: 0,
      source: 'road',
      geometry: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('falls back to estimated leg via routeWithFallback on ORS HTTP error and never leaks key or coordinates in warnings', async () => {
    const warnSpy = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('Rate limit exceeded', { status: 429 }),
    );

    const adapter = createOpenRouteServiceAdapter({
      apiKey: 'secret-ors-key',
      fetchFn: fetchMock as unknown as typeof fetch,
      onWarn: warnSpy,
    });

    const result = await routeWithFallback(
      adapter,
      { lat: 15.492, lng: 73.7736 },
      { lat: 15.5553, lng: 73.7517 },
      2000,
    );

    expect(result.source).toBe('estimated');
    expect(result.geometry).toBeNull();
    expect(result.distanceM).toBeGreaterThan(0);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const serializedWarn = JSON.stringify(warnSpy.mock.calls[0]);
    expect(serializedWarn).not.toContain('secret-ors-key');
    expect(serializedWarn).not.toContain('15.492');
    expect(serializedWarn).not.toContain('73.7736');
  });

  it('registers estimated stub when ORS_API_KEY is unset and ORS adapter when set', async () => {
    const appWithoutKey = Fastify({ logger: false });
    await appWithoutKey.register(routingPlugin);
    const est = await appWithoutKey.routingAdapter.directions(
      { lat: 15.492, lng: 73.7736 },
      { lat: 15.5553, lng: 73.7517 },
    );
    expect(est.source).toBe('estimated');
    expect(est.geometry).toBeNull();
    await appWithoutKey.close();

    const estDirect = await createEstimatedRoutingAdapter().directions(
      { lat: 15.492, lng: 73.7736 },
      { lat: 15.5553, lng: 73.7517 },
    );
    expect(estDirect.source).toBe('estimated');

    process.env.ORS_API_KEY = 'configured-key';
    const appWithKey = Fastify({ logger: false });
    await appWithKey.register(routingPlugin);
    expect(appWithKey.routingAdapter).toBeDefined();
    await appWithKey.close();
  });
});
