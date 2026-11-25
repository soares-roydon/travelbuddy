// Usage: pnpm db:migrate   (defined in root package.json)
// Reads .env from project root, then runs all *.sql files in db/migrations/ in order.

import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const rootDir = resolve(import.meta.dirname, '..');
const require = createRequire(join(rootDir, 'apps/api/package.json'));
const pg = require('pg');

// ── Load .env from project root if DATABASE_URL not already set ──────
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

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();

// Ensure migrations tracking table
await client.query(`
  CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
`);

const dir = join(import.meta.dirname, 'migrations');
const files = (await readdir(dir)).filter(f => f.endsWith('.sql')).sort();

for (const file of files) {
  const { rowCount } = await client.query(
    'SELECT 1 FROM _migrations WHERE name = $1', [file],
  );
  if (rowCount && rowCount > 0) {
    console.log(`⏭  ${file} (already applied)`);
    continue;
  }
  const sql = await readFile(join(dir, file), 'utf-8');
  console.log(`▶  ${file} …`);
  await client.query(sql);
  await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
  console.log(`✅ ${file}`);
}

await client.end();
console.log('Done.');
