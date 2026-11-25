import { createHash } from 'node:crypto';

export function seedUuid(key: string): string {
  const bytes = createHash('sha256').update(`travelbuddy:seed:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export interface SeedGroup {
  slug: string;
  name: string;
  sortOrder: number;
  types: Array<{ slug: string; name: string }>;
}

// SRS v1.2 Appendix A — 11 broad groups and 42 specific types (OI-002)
export const TAXONOMY_SEED: SeedGroup[] = [
  {
    slug: 'historical',
    name: 'Historical',
    sortOrder: 1,
    types: [
      { slug: 'fort', name: 'Fort' },
      { slug: 'historical_site', name: 'Historical Site' },
      { slug: 'monument', name: 'Monument' },
    ],
  },
  {
    slug: 'heritage',
    name: 'Heritage',
    sortOrder: 2,
    types: [
      { slug: 'heritage_house', name: 'Heritage House' },
      { slug: 'museum', name: 'Museum' },
      { slug: 'art_gallery', name: 'Art Gallery' },
    ],
  },
  {
    slug: 'food',
    name: 'Food',
    sortOrder: 3,
    types: [
      { slug: 'restaurant', name: 'Restaurant' },
      { slug: 'cafe', name: 'Cafe' },
      { slug: 'bakery', name: 'Bakery' },
      { slug: 'food_market', name: 'Food Market' },
      { slug: 'beach_shack', name: 'Beach Shack' },
    ],
  },
  {
    slug: 'drink',
    name: 'Drink',
    sortOrder: 4,
    types: [
      { slug: 'bar', name: 'Bar' },
      { slug: 'brewery', name: 'Brewery' },
      { slug: 'feni_distillery', name: 'Feni Distillery' },
    ],
  },
  {
    slug: 'entertainment',
    name: 'Entertainment',
    sortOrder: 5,
    types: [
      { slug: 'nightclub', name: 'Nightclub' },
      { slug: 'amusement_park', name: 'Amusement Park' },
      { slug: 'casino', name: 'Casino' },
      { slug: 'cinema', name: 'Cinema' },
      { slug: 'live_music_venue', name: 'Live Music Venue' },
    ],
  },
  {
    slug: 'nature',
    name: 'Nature',
    sortOrder: 6,
    types: [
      { slug: 'garden', name: 'Garden' },
      { slug: 'beach', name: 'Beach' },
      { slug: 'waterfall', name: 'Waterfall' },
      { slug: 'wildlife_sanctuary', name: 'Wildlife Sanctuary' },
      { slug: 'spice_plantation', name: 'Spice Plantation' },
      { slug: 'viewpoint', name: 'Viewpoint' },
      { slug: 'island', name: 'Island' },
    ],
  },
  {
    slug: 'religious',
    name: 'Religious',
    sortOrder: 7,
    types: [
      { slug: 'church', name: 'Church' },
      { slug: 'temple', name: 'Temple' },
      { slug: 'mosque', name: 'Mosque' },
      { slug: 'shrine', name: 'Shrine' },
    ],
  },
  {
    slug: 'adventure',
    name: 'Adventure',
    sortOrder: 8,
    types: [
      { slug: 'trekking', name: 'Trekking' },
      { slug: 'zipline', name: 'Zipline' },
      { slug: 'paragliding', name: 'Paragliding' },
    ],
  },
  {
    slug: 'water_sports',
    name: 'Water Sports',
    sortOrder: 9,
    types: [
      { slug: 'parasailing', name: 'Parasailing' },
      { slug: 'jet_skiing', name: 'Jet Skiing' },
      { slug: 'scuba_diving', name: 'Scuba Diving' },
      { slug: 'boat_cruise', name: 'Boat Cruise' },
    ],
  },
  {
    slug: 'shopping',
    name: 'Shopping',
    sortOrder: 10,
    types: [
      { slug: 'flea_market', name: 'Flea Market' },
      { slug: 'shopping_mall', name: 'Shopping Mall' },
      { slug: 'souvenir_shop', name: 'Souvenir Shop' },
    ],
  },
  {
    slug: 'wellness',
    name: 'Wellness',
    sortOrder: 11,
    types: [
      { slug: 'spa', name: 'Spa' },
      { slug: 'yoga_centre', name: 'Yoga Centre' },
    ],
  },
];

export interface SeedPlace {
  slug: string;
  name: string;
  description: string;
  address: string;
  locality: string;
  lat: number;
  lng: number;
  arrivalRadiusM: number | null;
  openingHours: { periods: Array<{ day: number; opens: string; closes: string }> } | null;
  externalRatingAvg: number;
  externalRatingCount: number;
  externalRatingSource: string;
  externalRatingAsOf: string;
  types: string[];
  photoCredit: string;
}

const DAILY_9_TO_18 = {
  periods: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '09:00', closes: '18:00' })),
};

export const GOA_PLACES_SEED: SeedPlace[] = [
  {
    slug: 'fort-aguada',
    name: 'Fort Aguada',
    description: '17th-century Portuguese coastal fort overlooking the Arabian Sea and Mandovi estuary.',
    address: 'Fort Aguada Rd, Aguada Fort Area, Candolim, Goa 403515',
    locality: 'Candolim',
    lat: 15.4920,
    lng: 73.7736,
    arrivalRadiusM: 150,
    openingHours: DAILY_9_TO_18,
    externalRatingAvg: 4.5,
    externalRatingCount: 18420,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['fort', 'historical_site', 'viewpoint'],
    photoCredit: 'Goa Heritage Archive',
  },
  {
    slug: 'basilica-of-bom-jesus',
    name: 'Basilica of Bom Jesus',
    description: 'UNESCO World Heritage baroque church in Old Goa housing the mortal remains of St. Francis Xavier.',
    address: 'Old Goa Rd, Bainguinim, Old Goa, Goa 403402',
    locality: 'Old Goa',
    lat: 15.5009,
    lng: 73.9116,
    arrivalRadiusM: 90,
    openingHours: DAILY_9_TO_18,
    externalRatingAvg: 4.7,
    externalRatingCount: 24100,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['church', 'historical_site', 'museum'],
    photoCredit: 'Goa Heritage Archive',
  },
  {
    slug: 'baga-beach',
    name: 'Baga Beach',
    description: 'Lively North Goa shoreline known for water sports, beach shacks, and sunset views.',
    address: 'Baga Beach, Calangute, Goa 403516',
    locality: 'Baga',
    lat: 15.5553,
    lng: 73.7517,
    arrivalRadiusM: 200,
    openingHours: null,
    externalRatingAvg: 4.4,
    externalRatingCount: 31200,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['beach', 'parasailing', 'beach_shack'],
    photoCredit: 'TravelBuddy Curated',
  },
  {
    slug: 'dudhsagar-waterfalls',
    name: 'Dudhsagar Waterfalls',
    description: 'Four-tiered waterfall on the Mandovi River inside the Western Ghats.',
    address: 'Sonaulim, Mollem, Goa 403410',
    locality: 'Sonaulim',
    lat: 15.3144,
    lng: 74.3143,
    arrivalRadiusM: 150,
    openingHours: {
      periods: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '07:00', closes: '17:00' })),
    },
    externalRatingAvg: 4.8,
    externalRatingCount: 15890,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['waterfall', 'trekking'],
    photoCredit: 'TravelBuddy Curated',
  },
  {
    slug: 'fontainhas-heritage-quarter',
    name: 'Fontainhas Heritage Quarter',
    description: 'Latin Quarter of Panaji lined with colourful Portuguese-era heritage houses, cafes, and galleries.',
    address: 'Fontainhas, Mala, Panaji, Goa 403001',
    locality: 'Panaji',
    lat: 15.4969,
    lng: 73.8318,
    arrivalRadiusM: 100,
    openingHours: null,
    externalRatingAvg: 4.6,
    externalRatingCount: 9420,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['heritage_house', 'cafe', 'art_gallery'],
    photoCredit: 'Panaji Walk',
  },
  {
    slug: 'chapora-fort',
    name: 'Chapora Fort',
    description: 'Hilltop laterite fort commanding panoramic views over Vagator Beach and the Chapora River.',
    address: 'Chapora Fort Trail, Vagator, Goa 403509',
    locality: 'Vagator',
    lat: 15.6064,
    lng: 73.7366,
    arrivalRadiusM: 150,
    openingHours: {
      periods: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '06:00', closes: '18:30' })),
    },
    externalRatingAvg: 4.4,
    externalRatingCount: 19300,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['fort', 'viewpoint'],
    photoCredit: 'Goa Heritage Archive',
  },
  {
    slug: 'anjuna-flea-market',
    name: 'Anjuna Flea Market',
    description: 'Iconic coastal market offering handicrafts, spices, street food, and souvenirs.',
    address: 'Monteiro Vaddo, Anjuna, Goa 403509',
    locality: 'Anjuna',
    lat: 15.5736,
    lng: 73.7410,
    arrivalRadiusM: 120,
    openingHours: {
      periods: [{ day: 3, opens: '09:00', closes: '18:00' }],
    },
    externalRatingAvg: 4.2,
    externalRatingCount: 8150,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['flea_market', 'food_market', 'souvenir_shop'],
    photoCredit: 'TravelBuddy Curated',
  },
  {
    slug: 'sahakari-spice-farm',
    name: 'Sahakari Spice Farm',
    description: 'Organic spice plantation near Ponda offering guided botanical tours and traditional Goan lunch.',
    address: 'Belgaum Hwy, Curti, Ponda, Goa 403401',
    locality: 'Ponda',
    lat: 15.4005,
    lng: 74.0273,
    arrivalRadiusM: 100,
    openingHours: DAILY_9_TO_18,
    externalRatingAvg: 4.5,
    externalRatingCount: 6780,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['spice_plantation', 'restaurant'],
    photoCredit: 'TravelBuddy Curated',
  },
  {
    slug: 'palolem-beach',
    name: 'Palolem Beach',
    description: 'Crescent-shaped South Goa bay framed by palms, calm waters, dolphin boat cruises, and yoga retreats.',
    address: 'Palolem, Canacona, Goa 403702',
    locality: 'Canacona',
    lat: 15.0100,
    lng: 74.0232,
    arrivalRadiusM: 200,
    openingHours: null,
    externalRatingAvg: 4.7,
    externalRatingCount: 22450,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['beach', 'boat_cruise', 'yoga_centre'],
    photoCredit: 'TravelBuddy Curated',
  },
  {
    slug: 'mangueshi-temple',
    name: 'Shri Manguesh Temple',
    description: 'Historic hillside Hindu temple in Priol notable for its seven-storey lamp tower and serene tank.',
    address: 'Mangeshi, Priol, Ponda, Goa 403404',
    locality: 'Priol',
    lat: 15.4508,
    lng: 73.9675,
    arrivalRadiusM: 80,
    openingHours: {
      periods: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '06:00', closes: '21:30' })),
    },
    externalRatingAvg: 4.8,
    externalRatingCount: 14200,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['temple', 'heritage_house'],
    photoCredit: 'Goa Heritage Archive',
  },
  {
    slug: 'bhagwan-mahavir-sanctuary',
    name: 'Bhagwan Mahavir Wildlife Sanctuary',
    description: 'Protected tropical forest reserve in Mollem home to hornbills, gaur, and forested trekking trails.',
    address: 'Mollem, Sanguem, Goa 403410',
    locality: 'Mollem',
    lat: 15.3772,
    lng: 74.2286,
    arrivalRadiusM: 250,
    openingHours: {
      periods: [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, opens: '08:00', closes: '17:30' })),
    },
    externalRatingAvg: 4.5,
    externalRatingCount: 4120,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['wildlife_sanctuary', 'trekking'],
    photoCredit: 'TravelBuddy Curated',
  },
  {
    slug: 'dona-paula-viewpoint',
    name: 'Dona Paula Viewpoint',
    description: 'Rocky headland promenade where the Zuari and Mandovi rivers meet the Arabian Sea.',
    address: 'Dona Paula Rd, Panaji, Goa 403004',
    locality: 'Dona Paula',
    lat: 15.4519,
    lng: 73.8012,
    arrivalRadiusM: 100,
    openingHours: null,
    externalRatingAvg: 4.3,
    externalRatingCount: 16900,
    externalRatingSource: 'google',
    externalRatingAsOf: '2026-01-15',
    types: ['viewpoint', 'jet_skiing', 'monument'],
    photoCredit: 'TravelBuddy Curated',
  },
];
