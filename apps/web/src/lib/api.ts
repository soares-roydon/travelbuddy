import type {
  AlternativeResult,
  AuthResult,
  Coordinates,
  ErrorCode,
  GenerateItineraryBody,
  Itinerary,
  ItineraryDraft,
  ItineraryInput,
  LiveTrip,
  MediaPurpose,
  MediaUpload,
  Photo,
  Place,
  PlaceSummary,
  ProblemDetails,
  RegisterBody,
  Review,
  StopStatus,
  Taxonomy,
  UpdateMeBody,
  User,
} from '@travelbuddy/contracts';

// ============================================================================
// Supplemental Contract Types (aligned with docs/travelbuddy-api-spec-v1.1.md)
// ============================================================================

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface PlaceMarker {
  id: string;
  name: string;
  location: Coordinates;
  groupId: string | null;
}

export interface ItinerarySummary {
  id: string;
  title: string | null;
  startDate: string;
  dayCount: number;
  stopCount: number;
  updatedAt: string;
}

export interface RouteLeg {
  fromPlaceId: string;
  toPlaceId: string;
  distanceM: number;
  durationS: number;
  source: 'road' | 'estimated';
  geometry: string | null;
}

export interface RoutesResponse {
  days: Array<{
    dayNo: number;
    legs: RouteLeg[];
  }>;
}

export interface DirectionsResponse {
  distanceM: number;
  durationS: number;
  source: 'road' | 'estimated';
  geometry: string | null;
}

export interface LiveTripSummary {
  id: string;
  itineraryId: string;
  dayNo: number;
  status: 'active' | 'ended';
  startedAt: string;
  endedAt: string | null;
  visitedCount: number;
  skippedCount: number;
  stopCount: number;
}

export interface WsTicketResponse {
  ticket: string;
  expiresInS: 30;
  wsPath: string;
}

export type ReportReason = 'spam' | 'abusive' | 'inappropriate_photo' | 'other';

export interface CreateMediaUploadResponse {
  upload: MediaUpload;
  put: {
    url: string;
    headers: Record<string, string>;
    expiresAt: string;
  };
}

export interface RefreshResult {
  accessToken: string;
  expiresInS: number;
}

// ============================================================================
// Error Normalization (RFC 9457 Problem Details)
// ============================================================================

export type ClientErrorCode = ErrorCode | 'network_error' | 'invalid_response';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ClientErrorCode;
  readonly title: string;
  readonly detail: string;
  readonly type: string;
  readonly requestId: string;
  readonly errors?: Array<{ path: string; message: string }>;
  readonly latest?: LiveTrip | Itinerary;
  readonly activeTripId?: string;
  readonly raw?: Record<string, unknown>;

  constructor(params: {
    status: number;
    code: ClientErrorCode;
    title: string;
    detail: string;
    type?: string;
    requestId?: string;
    errors?: Array<{ path: string; message: string }>;
    raw?: Record<string, unknown>;
  }) {
    super(params.detail || params.title);
    this.name = 'ApiError';
    this.status = params.status;
    this.code = params.code;
    this.title = params.title;
    this.detail = params.detail;
    this.type = params.type ?? 'about:blank';
    this.requestId = params.requestId ?? '';
    this.errors = params.errors;
    this.raw = params.raw;
    if (params.raw && typeof params.raw.latest === 'object' && params.raw.latest !== null) {
      this.latest = params.raw.latest as LiveTrip | Itinerary;
    }
    if (params.raw && typeof params.raw.activeTripId === 'string') {
      this.activeTripId = params.raw.activeTripId;
    }
  }
}

export function isApiError(err: unknown): err is ApiError {
  return err instanceof ApiError;
}

// ============================================================================
// In-Memory Access Token & Single-Flight Refresh (§2.4)
// ============================================================================

let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
const authListeners = new Set<(token: string | null) => void>();
let onSessionExpiredHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
  for (const listener of authListeners) {
    listener(token);
  }
}

export function subscribeAccessToken(listener: (token: string | null) => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function setOnSessionExpired(handler: (() => void) | null): void {
  onSessionExpiredHandler = handler;
}

export function clearAuthSession(): void {
  setAccessToken(null);
}

function getApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_URL ?? '';
  return configured.replace(/\/+$/, '');
}

export function buildApiUrl(path: string, query?: Record<string, unknown>): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = `${getApiBaseUrl()}${normalizedPath}`;
  if (!query) return base;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item !== undefined && item !== null) {
          params.append(key, String(item));
        }
      }
    } else {
      params.set(key, String(value));
    }
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

const AUTH_NO_REFRESH_PATHS = new Set([
  '/v1/auth/login',
  '/v1/auth/register',
  '/v1/auth/google',
  '/v1/auth/refresh',
  '/v1/auth/logout',
]);

async function parseErrorResponse(res: Response): Promise<ApiError> {
  const requestId = res.headers.get('x-request-id') ?? '';
  const contentType = res.headers.get('content-type') ?? '';

  if (contentType.includes('json')) {
    try {
      const body = (await res.json()) as Partial<ProblemDetails> & Record<string, unknown>;
      if (body && typeof body.code === 'string' && typeof body.detail === 'string') {
        return new ApiError({
          status: typeof body.status === 'number' ? body.status : res.status,
          code: body.code as ClientErrorCode,
          title: typeof body.title === 'string' ? body.title : res.statusText || 'Error',
          detail: body.detail,
          type: typeof body.type === 'string' ? body.type : 'about:blank',
          requestId: typeof body.requestId === 'string' ? body.requestId : requestId,
          errors: Array.isArray(body.errors) ? body.errors : undefined,
          raw: body,
        });
      }
    } catch {
      // Fall through to generic HTTP error
    }
  }

  return new ApiError({
    status: res.status,
    code:
      res.status === 401
        ? 'unauthorized'
        : res.status >= 500
          ? 'internal_error'
          : 'validation_failed',
    title: res.statusText || 'Request failed',
    detail: `Request failed with status ${res.status}`,
    requestId,
  });
}

/**
 * Single-flight refresh using the httpOnly `tb_refresh` cookie (`credentials: 'include'`).
 * Concurrent callers share the same in-flight promise to prevent rotating-token reuse errors.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      const res = await fetch(buildApiUrl('/v1/auth/refresh'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          Accept: 'application/json',
        },
      });

      if (!res.ok) {
        setAccessToken(null);
        onSessionExpiredHandler?.();
        return null;
      }

      const data = (await res.json()) as RefreshResult;
      if (!data || typeof data.accessToken !== 'string') {
        setAccessToken(null);
        return null;
      }
      setAccessToken(data.accessToken);
      return data.accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, unknown>;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Skip automatic bearer injection (for strictly public routes if needed) */
  skipAuth?: boolean;
  /** Internal flag preventing infinite 401 refresh loops */
  _retried?: boolean;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const {
    method = 'GET',
    body,
    query,
    headers = {},
    signal,
    skipAuth = false,
    _retried = false,
  } = options;

  const url = buildApiUrl(path, query);
  const reqHeaders = new Headers(headers);
  reqHeaders.set('Accept', 'application/json');

  if (body !== undefined && !reqHeaders.has('Content-Type')) {
    reqHeaders.set('Content-Type', 'application/json');
  }

  if (!skipAuth && accessToken && !reqHeaders.has('Authorization')) {
    reqHeaders.set('Authorization', `Bearer ${accessToken}`);
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'include',
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError({
      status: 0,
      code: 'network_error',
      title: 'Network error',
      detail: 'Unable to reach TravelBuddy API. Please check your connection.',
    });
  }

  if (res.status === 401 && !_retried && !skipAuth && !AUTH_NO_REFRESH_PATHS.has(path)) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      return apiRequest<T>(path, { ...options, _retried: true });
    }
  }

  if (!res.ok) {
    throw await parseErrorResponse(res);
  }

  if (res.status === 204 || res.status === 202 && res.headers.get('content-length') === '0') {
    return undefined as T;
  }

  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.includes('json')) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

// ============================================================================
// Typed API Client Surface
// ============================================================================

export const api = {
  auth: {
    async register(body: RegisterBody): Promise<AuthResult> {
      const result = await apiRequest<AuthResult>('/v1/auth/register', {
        method: 'POST',
        body,
        skipAuth: true,
      });
      setAccessToken(result.accessToken);
      return result;
    },
    async login(body: { email: string; password: string }): Promise<AuthResult> {
      const result = await apiRequest<AuthResult>('/v1/auth/login', {
        method: 'POST',
        body,
        skipAuth: true,
      });
      setAccessToken(result.accessToken);
      return result;
    },
    async google(idToken: string): Promise<AuthResult> {
      const result = await apiRequest<AuthResult>('/v1/auth/google', {
        method: 'POST',
        body: { idToken },
        skipAuth: true,
      });
      setAccessToken(result.accessToken);
      return result;
    },
    refresh: refreshAccessToken,
    async logout(): Promise<void> {
      try {
        await apiRequest<void>('/v1/auth/logout', { method: 'POST' });
      } finally {
        clearAuthSession();
      }
    },
  },

  me: {
    get: (signal?: AbortSignal) => apiRequest<User>('/v1/me', { signal }),
    update: (body: UpdateMeBody) =>
      apiRequest<User>('/v1/me', { method: 'PATCH', body }),
    changePassword: (body: { currentPassword: string; newPassword: string }) =>
      apiRequest<void>('/v1/me/password', { method: 'POST', body }),
    async deleteAccount(body: { password?: string } = {}): Promise<void> {
      await apiRequest<void>('/v1/me', { method: 'DELETE', body });
      clearAuthSession();
    },
    listReviews: (query?: { limit?: number; cursor?: string }, signal?: AbortSignal) =>
      apiRequest<Page<Review>>('/v1/me/reviews', { query, signal }),
  },

  places: {
    getTaxonomy: (signal?: AbortSignal) =>
      apiRequest<Taxonomy>('/v1/taxonomy', { signal, skipAuth: true }),
    list: (
      query?: {
        q?: string;
        near?: string;
        radiusM?: number;
        bbox?: string;
        groupId?: string[];
        interestId?: string[];
        limit?: number;
        cursor?: string;
      },
      signal?: AbortSignal,
    ) => apiRequest<Page<PlaceSummary>>('/v1/places', { query, signal, skipAuth: true }),
    listMarkers: (
      query: { bbox: string; groupId?: string[]; limit?: number },
      signal?: AbortSignal,
    ) =>
      apiRequest<{ items: PlaceMarker[] }>('/v1/places/markers', {
        query,
        signal,
        skipAuth: true,
      }),
    getById: (placeId: string, signal?: AbortSignal) =>
      apiRequest<Place>(`/v1/places/${encodeURIComponent(placeId)}`, {
        signal,
        skipAuth: true,
      }),
    listReviews: (
      placeId: string,
      query?: { sort?: 'recent' | 'rating_desc' | 'rating_asc'; limit?: number; cursor?: string },
      signal?: AbortSignal,
    ) =>
      apiRequest<Page<Review>>(`/v1/places/${encodeURIComponent(placeId)}/reviews`, {
        query,
        signal,
      }),
    listPhotos: (
      placeId: string,
      query?: { limit?: number; cursor?: string },
      signal?: AbortSignal,
    ) =>
      apiRequest<Page<Photo>>(`/v1/places/${encodeURIComponent(placeId)}/photos`, {
        query,
        signal,
        skipAuth: true,
      }),
  },

  itineraries: {
    generate: (body: GenerateItineraryBody) =>
      apiRequest<ItineraryDraft>('/v1/itineraries/generate', { method: 'POST', body }),
    create: (body: ItineraryInput, idempotencyKey?: string) =>
      apiRequest<Itinerary>('/v1/itineraries', {
        method: 'POST',
        body,
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      }),
    list: (query?: { limit?: number; cursor?: string }, signal?: AbortSignal) =>
      apiRequest<Page<ItinerarySummary>>('/v1/itineraries', { query, signal }),
    getById: (itineraryId: string, signal?: AbortSignal) =>
      apiRequest<Itinerary>(`/v1/itineraries/${encodeURIComponent(itineraryId)}`, { signal }),
    replace: (itineraryId: string, version: number, body: ItineraryInput) =>
      apiRequest<Itinerary>(`/v1/itineraries/${encodeURIComponent(itineraryId)}`, {
        method: 'PUT',
        body,
        headers: { 'If-Match': String(version) },
      }),
    patchTitle: (itineraryId: string, title: string | null) =>
      apiRequest<Itinerary>(`/v1/itineraries/${encodeURIComponent(itineraryId)}`, {
        method: 'PATCH',
        body: { title },
      }),
    remove: (itineraryId: string) =>
      apiRequest<void>(`/v1/itineraries/${encodeURIComponent(itineraryId)}`, {
        method: 'DELETE',
      }),
    getRoutes: (itineraryId: string, signal?: AbortSignal) =>
      apiRequest<RoutesResponse>(`/v1/itineraries/${encodeURIComponent(itineraryId)}/routes`, {
        signal,
      }),
  },

  routes: {
    directions: (origin: Coordinates, destination: Coordinates) =>
      apiRequest<DirectionsResponse>('/v1/routes/directions', {
        method: 'POST',
        body: { origin, destination },
      }),
  },

  liveTrips: {
    start: (body: { itineraryId: string; dayNo?: number }, idempotencyKey?: string) =>
      apiRequest<LiveTrip>('/v1/live-trips', {
        method: 'POST',
        body,
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      }),
    getActive: (signal?: AbortSignal) =>
      apiRequest<LiveTrip>('/v1/live-trips/active', { signal }),
    list: (query?: { limit?: number; cursor?: string }, signal?: AbortSignal) =>
      apiRequest<Page<LiveTripSummary>>('/v1/live-trips', { query, signal }),
    getById: (tripId: string, signal?: AbortSignal) =>
      apiRequest<LiveTrip>(`/v1/live-trips/${encodeURIComponent(tripId)}`, { signal }),
    createWsTicket: (tripId: string) =>
      apiRequest<WsTicketResponse>(
        `/v1/live-trips/${encodeURIComponent(tripId)}/ws-ticket`,
        { method: 'POST' },
      ),
    markStop: (
      tripId: string,
      stopId: string,
      body: { status: Exclude<StopStatus, 'current'>; expectedVersion: number },
      idempotencyKey?: string,
    ) =>
      apiRequest<LiveTrip>(
        `/v1/live-trips/${encodeURIComponent(tripId)}/stops/${encodeURIComponent(stopId)}`,
        {
          method: 'PATCH',
          body,
          headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
        },
      ),
    searchAlternatives: (
      tripId: string,
      body: {
        origin: Coordinates;
        limit?: number;
        groupIds?: string[];
        interestIds?: string[];
        maxStraightLineM?: number;
      },
    ) =>
      apiRequest<{ items: AlternativeResult[] }>(
        `/v1/live-trips/${encodeURIComponent(tripId)}/alternatives/search`,
        { method: 'POST', body },
      ),
    applyAlternative: (
      tripId: string,
      body: {
        placeId: string;
        mode: 'replace' | 'add';
        replaceStopId?: string;
        position?: number;
        expectedVersion: number;
      },
      idempotencyKey?: string,
    ) =>
      apiRequest<LiveTrip>(
        `/v1/live-trips/${encodeURIComponent(tripId)}/alternatives/apply`,
        {
          method: 'POST',
          body,
          headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
        },
      ),
    getRoutes: (tripId: string, signal?: AbortSignal) =>
      apiRequest<{ legs: RouteLeg[] }>(
        `/v1/live-trips/${encodeURIComponent(tripId)}/routes`,
        { signal },
      ),
    end: (tripId: string) =>
      apiRequest<LiveTrip>(`/v1/live-trips/${encodeURIComponent(tripId)}/end`, {
        method: 'POST',
      }),
    remove: (tripId: string) =>
      apiRequest<void>(`/v1/live-trips/${encodeURIComponent(tripId)}`, {
        method: 'DELETE',
      }),
  },

  reviews: {
    create: (
      placeId: string,
      body: { rating: number; body?: string; photoUploadIds?: string[] },
      idempotencyKey?: string,
    ) =>
      apiRequest<Review>(`/v1/places/${encodeURIComponent(placeId)}/reviews`, {
        method: 'POST',
        body,
        headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
      }),
    update: (
      reviewId: string,
      body: {
        rating?: number;
        body?: string | null;
        addPhotoUploadIds?: string[];
        removePhotoIds?: string[];
      },
    ) =>
      apiRequest<Review>(`/v1/reviews/${encodeURIComponent(reviewId)}`, {
        method: 'PATCH',
        body,
      }),
    remove: (reviewId: string) =>
      apiRequest<void>(`/v1/reviews/${encodeURIComponent(reviewId)}`, {
        method: 'DELETE',
      }),
    report: (reviewId: string, body: { reason: ReportReason; details?: string }) =>
      apiRequest<void>(`/v1/reviews/${encodeURIComponent(reviewId)}/report`, {
        method: 'POST',
        body,
      }),
  },

  media: {
    createUpload: (body: {
      contentType: 'image/jpeg' | 'image/png' | 'image/webp';
      sizeBytes: number;
      purpose: MediaPurpose;
    }) =>
      apiRequest<CreateMediaUploadResponse>('/v1/media/uploads', {
        method: 'POST',
        body,
      }),
    completeUpload: (uploadId: string) =>
      apiRequest<MediaUpload>(`/v1/media/uploads/${encodeURIComponent(uploadId)}/complete`, {
        method: 'POST',
      }),
    getUpload: (uploadId: string, signal?: AbortSignal) =>
      apiRequest<MediaUpload>(`/v1/media/uploads/${encodeURIComponent(uploadId)}`, { signal }),
  },
};
