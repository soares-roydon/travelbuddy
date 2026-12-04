// Usage: pnpm db:seed (defined in root package.json)
// Idempotently seeds Appendix A taxonomy (11 groups, 42 interests/categories) and Goa POIs.
// By default runs taxonomy + real SQL datasets (attractions.sql, food_and_drink.sql).
// Flags: --taxonomy-only (taxonomy only), --dummy (taxonomy + GOA_PLACES_SEED fixtures).

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type pg from 'pg';
import { GOA_PLACES_SEED, TAXONOMY_SEED, seedUuid } from './data.js';

type Queryable = Pick<pg.PoolClient, 'query'>;

const REAL_SEED_FILES = ['attractions.sql', 'food_and_drink.sql'] as const;

export interface SeedOptions {
  taxonomyOnly?: boolean;
  dummy?: boolean;
}

/** Idempotently seeds all 11 interest groups, 42 interests, and matching ltree categories. */
export async function seedTaxonomy(client: Queryable): Promise<{
  groupIdsBySlug: Map<string, string>;
  interestIdsBySlug: Map<string, string>;
  categoryIdsBySlug: Map<string, string>;
}> {
  const groupIdsBySlug = new Map<string, string>();
  const interestIdsBySlug = new Map<string, string>();
  const categoryIdsBySlug = new Map<string, string>();

  for (const group of TAXONOMY_SEED) {
    const groupId = seedUuid(`group:${group.slug}`);
    const { rows: groupRows } = await client.query<{ id: string }>(
      `
      INSERT INTO interest_groups (id, slug, name, sort_order)
      VALUES ($1::uuid, $2, $3, $4)
      ON CONFLICT (slug) DO UPDATE SET
        name = EXCLUDED.name,
        sort_order = EXCLUDED.sort_order
      RETURNING id
      `,
      [groupId, group.slug, group.name, group.sortOrder],
    );
    const resolvedGroupId = groupRows[0]!.id;
    groupIdsBySlug.set(group.slug, resolvedGroupId);

    const rootCatId = seedUuid(`category:${group.slug}`);
    const { rows: rootCatRows } = await client.query<{ id: string }>(
      `
      INSERT INTO categories (id, slug, name, path)
      VALUES ($1::uuid, $2, $3, $4::ltree)
      ON CONFLICT (slug) DO UPDATE SET
        name = EXCLUDED.name,
        path = EXCLUDED.path
      RETURNING id
      `,
      [rootCatId, group.slug, group.name, group.slug],
    );
    categoryIdsBySlug.set(group.slug, rootCatRows[0]!.id);

    for (let i = 0; i < group.types.length; i++) {
      const item = group.types[i]!;
      const sortOrder = i + 1;

      const interestId = seedUuid(`interest:${item.slug}`);
      const { rows: interestRows } = await client.query<{ id: string }>(
        `
        INSERT INTO interests (id, group_id, slug, name, sort_order)
        VALUES ($1::uuid, $2::uuid, $3, $4, $5)
        ON CONFLICT (slug) DO UPDATE SET
          group_id = EXCLUDED.group_id,
          name = EXCLUDED.name,
          sort_order = EXCLUDED.sort_order
        RETURNING id
        `,
        [interestId, resolvedGroupId, item.slug, item.name, sortOrder],
      );
      interestIdsBySlug.set(item.slug, interestRows[0]!.id);

      const catId = seedUuid(`category:${group.slug}.${item.slug}`);
      const ltreePath = `${group.slug}.${item.slug}`;
      const { rows: catRows } = await client.query<{ id: string }>(
        `
        INSERT INTO categories (id, slug, name, path)
        VALUES ($1::uuid, $2, $3, $4::ltree)
        ON CONFLICT (slug) DO UPDATE SET
          name = EXCLUDED.name,
          path = EXCLUDED.path
        RETURNING id
        `,
        [catId, item.slug, item.name, ltreePath],
      );
      categoryIdsBySlug.set(item.slug, catRows[0]!.id);
    }
  }

  return { groupIdsBySlug, interestIdsBySlug, categoryIdsBySlug };
}

/** Idempotently seeds minimal Goa POIs, categories, interests, and curated photos. */
export async function seedGoaPlaces(
  client: Queryable,
  maps: { interestIdsBySlug: Map<string, string>; categoryIdsBySlug: Map<string, string> },
): Promise<void> {
  for (const place of GOA_PLACES_SEED) {
    const placeId = seedUuid(`place:${place.slug}`);

    await client.query(
      `
      INSERT INTO places (
        id, name, description, address, locality, region_id,
        geom, opening_hours, arrival_radius_m, is_active,
        external_rating_avg, external_rating_count, external_rating_source, external_rating_as_of
      )
      VALUES (
        $1::uuid, $2, $3, $4, $5, 'goa',
        ST_SetSRID(ST_MakePoint($6, $7), 4326)::geography,
        $8::jsonb, $9, true,
        $10, $11, $12, $13::date
      )
      ON CONFLICT (id) DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        address = EXCLUDED.address,
        locality = EXCLUDED.locality,
        geom = EXCLUDED.geom,
        opening_hours = EXCLUDED.opening_hours,
        arrival_radius_m = EXCLUDED.arrival_radius_m,
        is_active = EXCLUDED.is_active,
        external_rating_avg = EXCLUDED.external_rating_avg,
        external_rating_count = EXCLUDED.external_rating_count,
        external_rating_source = EXCLUDED.external_rating_source,
        external_rating_as_of = EXCLUDED.external_rating_as_of
      `,
      [
        placeId,
        place.name,
        place.description,
        place.address,
        place.locality,
        place.lng,
        place.lat,
        place.openingHours ? JSON.stringify(place.openingHours) : null,
        place.arrivalRadiusM,
        place.externalRatingAvg,
        place.externalRatingCount,
        place.externalRatingSource,
        place.externalRatingAsOf,
      ],
    );

    for (const typeSlug of place.types) {
      const catId = maps.categoryIdsBySlug.get(typeSlug);
      if (catId) {
        await client.query(
          `INSERT INTO place_categories (place_id, category_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`,
          [placeId, catId],
        );
      }

      const interestId = maps.interestIdsBySlug.get(typeSlug);
      if (interestId) {
        await client.query(
          `INSERT INTO place_interests (place_id, interest_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING`,
          [placeId, interestId],
        );
      }
    }

    const photoId = seedUuid(`curated-photo:${place.slug}:0`);
    await client.query(
      `
      INSERT INTO curated_photos (
        id, place_id, source, thumb_url, medium_url, large_url, width, height, credit, sort_order
      )
      VALUES ($1::uuid, $2::uuid, 'curated', $3, $4, $5, 1600, 1067, $6, 0)
      ON CONFLICT (id) DO UPDATE SET
        thumb_url = EXCLUDED.thumb_url,
        medium_url = EXCLUDED.medium_url,
        large_url = EXCLUDED.large_url,
        credit = EXCLUDED.credit
      `,
      [
        photoId,
        placeId,
        `https://cdn.travelbuddy.example/curated/${place.slug}/thumb.webp`,
        `https://cdn.travelbuddy.example/curated/${place.slug}/medium.webp`,
        `https://cdn.travelbuddy.example/curated/${place.slug}/large.webp`,
        place.photoCredit,
      ],
    );
  }
}

/** Executes real SQL seed datasets (`attractions.sql`, `food_and_drink.sql`) idempotently. */
export async function seedRealPlacesFromSql(client: Queryable): Promise<void> {
  for (const file of REAL_SEED_FILES) {
    const sqlPath = join(import.meta.dirname, file);
    const sql = await readFile(sqlPath, 'utf-8');
    await client.query(sql);
  }
}

/** Runs taxonomy and Goa places seed inside transactions. */
export async function seedDatabase(client: Queryable, options: SeedOptions = {}): Promise<void> {
  await client.query('BEGIN');
  try {
    const maps = await seedTaxonomy(client);
    if (options.dummy) {
      await seedGoaPlaces(client, maps);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }

  if (!options.taxonomyOnly && !options.dummy) {
    await seedRealPlacesFromSql(client);
  }
}

async function runCli(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  const taxonomyOnly = args.has('--taxonomy-only');
  const dummy = args.has('--dummy');

  const rootDir = resolve(import.meta.dirname, '../..');
  const require = createRequire(join(rootDir, 'apps/api/package.json'));
  const pgMod = require('pg') as typeof pg;

  try {
    const raw = await readFile(join(rootDir, '.env'), 'utf-8');
    for (const line of raw.split('\n')) {
      const l = line.trim();
      if (!l || l.startsWith('#')) continue;
      const eq = l.indexOf('=');
      if (eq < 1) continue;
      const key = l.slice(0, eq);
      if (!(key in process.env)) process.env[key] = l.slice(eq + 1);
    }
  } catch {
    // .env not found — rely on existing env vars
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is not set');
    process.exit(1);
  }

  const client = new pgMod.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await seedDatabase(client, { taxonomyOnly, dummy });
    if (taxonomyOnly) {
      console.log(`Seeded ${TAXONOMY_SEED.length} interest groups and 42 interests/categories.`);
    } else if (dummy) {
      console.log(`Seeded ${TAXONOMY_SEED.length} interest groups, 42 interests/categories, and ${GOA_PLACES_SEED.length} dummy Goa places.`);
    } else {
      console.log(`Seeded ${TAXONOMY_SEED.length} interest groups, 42 interests/categories, and real SQL datasets (${REAL_SEED_FILES.join(', ')}).`);
    }
  } finally {
    await client.end();
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  runCli().catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
