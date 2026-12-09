import fp from 'fastify-plugin';
import { estimateRouteLeg, type RouteResult } from '../shared/routing-adapter.js';

export interface RoutingAdapter {
  directions(
    origin: { lat: number; lng: number },
    destination: { lat: number; lng: number },
  ): Promise<RouteResult>;
}

export interface OpenRouteServiceConfig {
  apiKey: string;
  baseUrl?: string;
  profile?: string;
  timeoutMs?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  fetchFn?: typeof fetch;
  onWarn?: (meta: { status?: number; message: string }) => void;
}

const DEFAULT_ORS_BASE_URL = 'https://api.heigit.org/openrouteservice';
const DEFAULT_ORS_PROFILE = 'driving-car';
const DEFAULT_ORS_TIMEOUT_MS = 1800;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_MAX_CACHE_ENTRIES = 2000;

interface OrsFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

interface OrsDirectionsResponse {
  routes?: Array<{
    summary?: {
      distance?: unknown;
      duration?: unknown;
    };
    geometry?: unknown;
  }>;
}

function buildOrsDirectionsUrl(baseUrl: string | undefined, profile: string | undefined): string {
  const normalizedBase = (baseUrl?.trim() || DEFAULT_ORS_BASE_URL).replace(/\/+$/, '');
  const normalizedProfile = encodeURIComponent(profile?.trim() || DEFAULT_ORS_PROFILE);
  if (normalizedBase.endsWith('/v2/directions')) {
    return `${normalizedBase}/${normalizedProfile}`;
  }
  return `${normalizedBase}/v2/directions/${normalizedProfile}`;
}

function buildRouteCacheKey(
  profile: string,
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
): string {
  return `${profile}:${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}->${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;
}

/** Stub routing adapter returning straight-line × 1.4 detour estimates (BR-009, NFR-014). */
export function createEstimatedRoutingAdapter(): RoutingAdapter {
  return {
    async directions(origin, destination) {
      return estimateRouteLeg(origin, destination);
    },
  };
}

/**
 * OpenRouteService v2 Directions adapter with in-memory TTL cache and in-flight deduplication.
 * Never writes coordinates to Postgres, Redis, or logs (BR-019, NFR-032).
 */
export function createOpenRouteServiceAdapter(config: OpenRouteServiceConfig): RoutingAdapter {
  const apiKey = config.apiKey.trim();
  const profile = config.profile?.trim() || DEFAULT_ORS_PROFILE;
  const endpoint = buildOrsDirectionsUrl(config.baseUrl, profile);
  const timeoutMs = config.timeoutMs ?? DEFAULT_ORS_TIMEOUT_MS;
  const cacheTtlMs = config.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxCacheEntries = config.maxCacheEntries ?? DEFAULT_MAX_CACHE_ENTRIES;
  const fetchFn = config.fetchFn ?? fetch;

  const cache = new Map<string, { value: RouteResult; expiresAt: number }>();
  const inFlight = new Map<string, Promise<RouteResult>>();

  const getCached = (key: string): RouteResult | null => {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  };

  const setCached = (key: string, value: RouteResult): void => {
    if (cacheTtlMs <= 0 || maxCacheEntries <= 0) return;
    if (cache.size >= maxCacheEntries) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) {
        cache.delete(oldestKey);
      }
    }
    cache.set(key, { value, expiresAt: Date.now() + cacheTtlMs });
  };

  return {
    async directions(origin, destination): Promise<RouteResult> {
      if (origin.lat === destination.lat && origin.lng === destination.lng) {
        return { distanceM: 0, durationS: 0, source: 'road', geometry: null };
      }

      const key = buildRouteCacheKey(profile, origin, destination);
      const cached = getCached(key);
      if (cached) {
        return cached;
      }

      const existing = inFlight.get(key);
      if (existing) {
        return existing;
      }

      const requestPromise = (async (): Promise<RouteResult> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const res = (await fetchFn(endpoint, {
            method: 'POST',
            headers: {
              Authorization: apiKey,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              coordinates: [
                [origin.lng, origin.lat],
                [destination.lng, destination.lat],
              ],
            }),
            signal: controller.signal,
          })) as unknown as OrsFetchResponse;

          if (!res.ok) {
            config.onWarn?.({
              status: res.status,
              message: 'OpenRouteService directions request failed',
            });
            throw new Error(`OpenRouteService returned status ${res.status}`);
          }

          const payload = (await res.json()) as OrsDirectionsResponse;
          const firstRoute = payload.routes?.[0];
          const distanceM = firstRoute?.summary?.distance;
          const durationS = firstRoute?.summary?.duration;

          if (
            typeof distanceM !== 'number' ||
            !Number.isFinite(distanceM) ||
            distanceM < 0 ||
            typeof durationS !== 'number' ||
            !Number.isFinite(durationS) ||
            durationS < 0
          ) {
            config.onWarn?.({ message: 'OpenRouteService response missing valid route summary' });
            throw new Error('Invalid OpenRouteService response');
          }

          let geometry: string | null = null;
          if (typeof firstRoute?.geometry === 'string' && firstRoute.geometry.length > 0) {
            geometry = firstRoute.geometry;
          } else if (
            firstRoute?.geometry &&
            typeof firstRoute.geometry === 'object' &&
            'type' in firstRoute.geometry
          ) {
            geometry = JSON.stringify(firstRoute.geometry);
          }

          const result: RouteResult = {
            distanceM: Math.round(distanceM * 100) / 100,
            durationS: Math.round(durationS * 100) / 100,
            source: 'road',
            geometry,
          };
          setCached(key, result);
          return result;
        } finally {
          clearTimeout(timer);
        }
      })();

      inFlight.set(key, requestPromise);
      try {
        return await requestPromise;
      } finally {
        inFlight.delete(key);
      }
    },
  };
}

declare module 'fastify' {
  interface FastifyInstance {
    routingAdapter: RoutingAdapter;
  }
}

export const routingPlugin = fp(async (app) => {
  const orsApiKey = process.env.ORS_API_KEY?.trim();
  const routingAdapter: RoutingAdapter = orsApiKey
    ? createOpenRouteServiceAdapter({
        apiKey: orsApiKey,
        baseUrl: process.env.ROUTING_URL,
        profile: process.env.ORS_PROFILE,
        onWarn: (meta) => app.log.warn(meta, 'routing fallback triggered'),
      })
    : createEstimatedRoutingAdapter();

  app.decorate('routingAdapter', routingAdapter);
});
