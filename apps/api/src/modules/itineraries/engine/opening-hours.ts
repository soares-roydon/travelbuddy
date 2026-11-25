import type {
  DaySchema,
  OpeningHoursSchema,
  PlaceSummary,
  WarningSchema,
} from '@travelbuddy/contracts';
import type { Static } from '@sinclair/typebox';

export type Day = Static<typeof DaySchema>;
export type OpeningHours = Static<typeof OpeningHoursSchema>;
export type Warning = Static<typeof WarningSchema>;

/** Default visit durations (minutes) per category/type slug (SRS OI-004). */
export const DEFAULT_PLANNED_MINUTES_BY_TYPE: Readonly<Record<string, number>> = {
  amusement_park: 180,
  wildlife_sanctuary: 150,
  trekking: 150,
  beach: 120,
  waterfall: 120,
  spice_plantation: 120,
  boat_cruise: 120,
  island: 120,
  scuba_diving: 120,
  museum: 90,
  flea_market: 90,
  shopping_mall: 90,
  spa: 90,
  yoga_centre: 90,
  fort: 75,
  historical_site: 75,
  heritage_house: 60,
  art_gallery: 60,
  garden: 60,
  restaurant: 60,
  food_market: 60,
  beach_shack: 75,
  bar: 60,
  brewery: 75,
  feni_distillery: 60,
  nightclub: 120,
  live_music_venue: 90,
  cinema: 120,
  parasailing: 60,
  jet_skiing: 45,
  paragliding: 60,
  zipline: 60,
  church: 45,
  temple: 45,
  mosque: 45,
  shrine: 30,
  monument: 45,
  viewpoint: 45,
  cafe: 45,
  bakery: 30,
  souvenir_shop: 45,
};

export const DEFAULT_PLANNED_MINUTES = 60;

/** Infers default planned visit minutes from a place's primary category slugs (OI-004). */
export function inferPlannedMinutes(place: PlaceSummary): number {
  for (const cat of place.categories) {
    const minutes = DEFAULT_PLANNED_MINUTES_BY_TYPE[cat.slug];
    if (minutes !== undefined) {
      return minutes;
    }
  }
  return DEFAULT_PLANNED_MINUTES;
}

/** Pure UTC ISO date (`YYYY-MM-DD`) day offset calculation. */
export function addDaysIsoDate(startDate: string, offsetDays: number): string {
  const [y, m, d] = startDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + offsetDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Returns UTC day-of-week (0 = Sunday .. 6 = Saturday) for `YYYY-MM-DD`. */
export function isoDateWeekday(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay();
}

function parseHhMm(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
}

/** Checks if a place has at least one opening period on the given weekday. */
export function isPlaceOpenOnWeekday(
  openingHours: OpeningHours | null | undefined,
  weekday: number,
): boolean {
  if (!openingHours || openingHours.periods.length === 0) return true;
  return openingHours.periods.some((p) => p.day === weekday);
}

/**
 * Evaluates opening hours as a soft preference across ordered days (SRS OI-005).
 * Assumes day starts at 09:00 local time and advances by `plannedMinutes` + `legToNext.durationS`.
 */
export function checkOpeningHoursWarnings(
  days: readonly Day[],
  openingHoursByPlaceId: ReadonlyMap<string, OpeningHours | null>,
  dayStartMinute = 9 * 60,
): Warning[] {
  const conflicts: string[] = [];

  for (const day of days) {
    const weekday = isoDateWeekday(day.date);
    let currentMinute = dayStartMinute;

    for (const stop of day.stops) {
      const hours = openingHoursByPlaceId.get(stop.place.id);
      const visitMins = stop.plannedMinutes ?? DEFAULT_PLANNED_MINUTES;

      if (hours && hours.periods.length > 0) {
        const dayPeriods = hours.periods.filter((p) => p.day === weekday);
        if (dayPeriods.length === 0) {
          conflicts.push(`${stop.place.name} (Day ${day.dayNo})`);
        } else {
          const arrivalMinute = currentMinute;
          const fitsAnyPeriod = dayPeriods.some((p) => {
            const opens = parseHhMm(p.opens);
            const closes = parseHhMm(p.closes);
            // Allow overnight close if closes < opens
            const effectiveCloses = closes < opens ? closes + 24 * 60 : closes;
            return arrivalMinute >= opens && arrivalMinute < effectiveCloses;
          });
          if (!fitsAnyPeriod) {
            conflicts.push(`${stop.place.name} (Day ${day.dayNo})`);
          }
        }
      }

      const travelMins = stop.legToNext ? Math.round(stop.legToNext.durationS / 60) : 0;
      currentMinute += visitMins + travelMins;
    }
  }

  if (conflicts.length === 0) {
    return [];
  }

  return [
    {
      code: 'outside_opening_hours',
      message: `Some stops may fall outside opening hours: ${conflicts.join(', ')}.`,
    },
  ];
}
