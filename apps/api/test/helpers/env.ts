// Load root .env into process.env for integration tests
// (vitest setupFile — runs before every test suite)
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

// Keep external routing stubbed during automated tests unless explicitly overridden by caller env
const TEST_STUBBED_ENV_KEYS = new Set(['ORS_API_KEY']);

const rootDir = resolve(import.meta.dirname, '../../../..');
try {
  const raw = await readFile(resolve(rootDir, '.env'), 'utf-8');
  for (const line of raw.split('\n')) {
    const l = line.trim();
    if (!l || l.startsWith('#')) continue;
    const eq = l.indexOf('=');
    if (eq < 1) continue;
    const key = l.slice(0, eq);
    if (TEST_STUBBED_ENV_KEYS.has(key)) continue;
    if (!(key in process.env)) process.env[key] = l.slice(eq + 1);
  }
} catch {
  // .env not found — rely on existing env vars or CI secrets
}
