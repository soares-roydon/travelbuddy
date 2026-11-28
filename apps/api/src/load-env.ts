import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Load root `.env` into `process.env` for local development without overwriting
 * variables already present in the environment.
 */
export function loadRootEnv(
  env: NodeJS.ProcessEnv = process.env,
  envPath: string = resolve(import.meta.dirname, '../../..', '.env'),
): void {
  try {
    const raw = readFileSync(envPath, 'utf-8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq < 1) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!key || key in env) continue;
      let value = trimmed.slice(eq + 1).trim();
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1);
      }
      env[key] = value;
    }
  } catch {
    // .env is optional; production and CI inject env vars directly
  }
}

loadRootEnv();
