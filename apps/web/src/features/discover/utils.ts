import type { PlaceSummary } from '@travelbuddy/contracts';
import type { SceneName } from '@/components/svg/Icon';
import { isApiError } from '@/lib/api';

/**
 * Default Goa bounding box (west,south,east,north) used on initial Explore load
 * before MapLibre fires its first moveend event.
 */
export const GOA_DEFAULT_BBOX = '73.650000,14.890000,74.350000,15.800000';

/**
 * Maps a place's categories/id to a deterministic fallback scenic illustration.
 */
export function pickPlaceScene(place: {
  id: string;
  categories?: Array<{ slug: string; name: string; groupName?: string }>;
}): SceneName {
  const slugs = (place.categories ?? [])
    .map((c) => `${c.slug} ${c.name} ${c.groupName ?? ''}`.toLowerCase())
    .join(' ');
  if (slugs.includes('fort') || slugs.includes('citadel') || slugs.includes('monument')) {
    return 'fort';
  }
  if (
    slugs.includes('church') ||
    slugs.includes('temple') ||
    slugs.includes('mosque') ||
    slugs.includes('shrine') ||
    slugs.includes('chapel') ||
    slugs.includes('religious')
  ) {
    return 'church';
  }
  if (
    slugs.includes('beach') ||
    slugs.includes('nature') ||
    slugs.includes('waterfall') ||
    slugs.includes('sanctuary') ||
    slugs.includes('garden') ||
    slugs.includes('viewpoint') ||
    slugs.includes('island') ||
    slugs.includes('coast') ||
    slugs.includes('bay')
  ) {
    return 'beach';
  }
  if (
    slugs.includes('museum') ||
    slugs.includes('heritage') ||
    slugs.includes('gallery') ||
    slugs.includes('market') ||
    slugs.includes('cafe') ||
    slugs.includes('bakery') ||
    slugs.includes('restaurant') ||
    slugs.includes('bar') ||
    slugs.includes('food') ||
    slugs.includes('shopping') ||
    slugs.includes('spa') ||
    slugs.includes('house')
  ) {
    return 'house';
  }

  const scenes: SceneName[] = ['fort', 'house', 'church', 'beach'];
  let hash = 0;
  for (let i = 0; i < place.id.length; i += 1) {
    hash = (hash * 31 + place.id.charCodeAt(i)) >>> 0;
  }
  return scenes[hash % scenes.length] ?? 'fort';
}

/**
 * Formats distances in meters cleanly for place cards (BR-009: straight-line distance).
 */
export function formatDistanceM(meters?: number): string | null {
  if (meters === undefined || !Number.isFinite(meters)) return null;
  if (meters < 1000) return `${Math.round(meters)} m away`;
  return `${(meters / 1000).toFixed(1)} km away`;
}

/**
 * Formats an ISO-8601 timestamp into a concise relative label for reviews.
 */
export function formatRelativeDate(iso: string, now = Date.now()): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return '';
  const diffMs = Math.max(0, now - ts);
  const diffDays = Math.floor(diffMs / 86_400_000);
  if (diffDays === 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  const diffWeeks = Math.floor(diffDays / 7);
  if (diffWeeks === 1) return '1 week ago';
  if (diffWeeks < 5) return `${diffWeeks} weeks ago`;
  const diffMonths = Math.floor(diffDays / 30);
  if (diffMonths === 1) return 'last month';
  if (diffMonths < 12) return `${diffMonths} months ago`;
  return new Date(ts).toLocaleDateString('en-IN', {
    month: 'short',
    year: 'numeric',
  });
}

function formatTime24to12(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return hhmm;
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export interface FormattedOpeningHours {
  todayText: string;
  statusLabel: string;
  isOpen: boolean | null;
  weekLines: Array<{ dayLabel: string; hoursText: string; isToday: boolean }>;
}

/**
 * Computes concise live open/closed status string matching the redesign cards
 * ("Open until 5:30 pm", "Open 24 hours", "Closed · opens 9:00 am").
 */
export function formatOpeningStatus(
  openingHours?: { periods: Array<{ day: number; opens: string; closes: string }> } | null,
  now = new Date(),
): { isOpen: boolean | null; label: string } {
  if (!openingHours || openingHours.periods.length === 0) {
    return { isOpen: null, label: '' };
  }

  const todayDay = now.getDay();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const todayPeriods = openingHours.periods
    .filter((p) => p.day === todayDay)
    .sort((a, b) => a.opens.localeCompare(b.opens));

  for (const p of todayPeriods) {
    if (p.opens === '00:00' && (p.closes === '23:59' || p.closes === '24:00')) {
      return { isOpen: true, label: 'Open 24 hours' };
    }
    if (hhmm >= p.opens && hhmm < p.closes) {
      return { isOpen: true, label: `Open until ${formatTime24to12(p.closes)}` };
    }
  }

  const upcomingToday = todayPeriods.find((p) => p.opens > hhmm);
  if (upcomingToday) {
    return { isOpen: false, label: `Closed · opens ${formatTime24to12(upcomingToday.opens)}` };
  }

  for (let offset = 1; offset <= 7; offset += 1) {
    const nextDay = (todayDay + offset) % 7;
    const nextPeriods = openingHours.periods
      .filter((p) => p.day === nextDay)
      .sort((a, b) => a.opens.localeCompare(b.opens));
    if (nextPeriods.length > 0) {
      return { isOpen: false, label: `Closed · opens ${formatTime24to12(nextPeriods[0].opens)}` };
    }
  }

  return { isOpen: false, label: 'Closed now' };
}

/**
 * Formats Place.openingHours periods for today's summary and full week breakdown.
 */
export function formatOpeningHours(
  openingHours: { periods: Array<{ day: number; opens: string; closes: string }> } | null,
  todayDay = new Date().getDay(),
): FormattedOpeningHours {
  if (!openingHours || openingHours.periods.length === 0) {
    return {
      todayText: 'Opening hours not listed',
      statusLabel: '',
      isOpen: null,
      weekLines: [],
    };
  }

  const status = formatOpeningStatus(openingHours);
  const todayPeriods = openingHours.periods.filter((p) => p.day === todayDay);
  const todayText =
    todayPeriods.length > 0
      ? `Open today ${todayPeriods
          .map((p) => `${formatTime24to12(p.opens)} to ${formatTime24to12(p.closes)}`)
          .join(', ')}`
      : 'Closed today';

  const weekLines = DAY_NAMES.map((dayLabel, dayIdx) => {
    const periods = openingHours.periods.filter((p) => p.day === dayIdx);
    const hoursText =
      periods.length > 0
        ? periods
            .map((p) => `${formatTime24to12(p.opens)} – ${formatTime24to12(p.closes)}`)
            .join(', ')
        : 'Closed';
    return {
      dayLabel,
      hoursText,
      isToday: dayIdx === todayDay,
    };
  });

  return {
    todayText,
    statusLabel: status.label,
    isOpen: status.isOpen,
    weekLines,
  };
}

/**
 * Summarizes category + locality subtitle for a PlaceSummary card.
 */
export function formatPlaceSubtitle(place: Pick<PlaceSummary, 'categories' | 'locality'>): string {
  const cat = place.categories[0]?.name ?? 'Place';
  return place.locality ? `${cat} · ${place.locality}` : cat;
}

/**
 * Normalizes RFC 9457 ApiError and unknown errors into user-safe messages (§2.5, §2.8).
 */
export function formatApiError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (!isApiError(err)) {
    return err instanceof Error && err.message ? err.message : fallback;
  }

  switch (err.code) {
    case 'invalid_bbox':
      return 'Map area is too wide or invalid. Zoom in to load places.';
    case 'rate_limited':
      return 'Too many requests right now. Please wait a moment and try again.';
    case 'not_found':
      return 'This place or review is no longer available.';
    case 'forbidden':
      return 'You do not have permission to modify this review.';
    case 'review_exists':
      return 'You have already reviewed this place. You can edit your existing review instead.';
    case 'already_reported':
      return 'You have already reported this review.';
    case 'invalid_upload':
      return 'One or more uploaded photos are invalid or still processing.';
    case 'photo_limit_exceeded':
      return 'A review can have at most 5 photos.';
    case 'version_conflict':
      return 'This itinerary was updated elsewhere. Refresh to load the latest version.';
    case 'validation_failed':
      if (err.errors && err.errors.length > 0) {
        return err.errors.map((e) => e.message).join(' ');
      }
      return err.detail || fallback;
    case 'network_error':
      return 'Unable to reach TravelBuddy right now. Check your connection and retry.';
    default:
      return err.detail || err.title || fallback;
  }
}

export function getRatingLabel(rating: number): string {
  switch (rating) {
    case 1:
      return 'Poor';
    case 2:
      return 'Fair';
    case 3:
      return 'Good';
    case 4:
      return 'Great';
    case 5:
      return 'Loved it';
    default:
      return 'Tap a star';
  }
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
