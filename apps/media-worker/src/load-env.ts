import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function applyEnvFile(envPath: string, env: NodeJS.ProcessEnv): void {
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
    // Env files are optional; production and Docker inject env vars directly
  }
}

/**
 * Loads `apps/media-worker/.env.local`, `apps/media-worker/.env`, and root `.env`
 * in precedence order without overwriting variables already set in `process.env`.
 */
export function loadWorkerEnv(env: NodeJS.ProcessEnv = process.env): void {
  const appDir = resolve(import.meta.dirname, '..');
  const repoRoot = resolve(import.meta.dirname, '../../..');

  applyEnvFile(resolve(appDir, '.env.local'), env);
  applyEnvFile(resolve(appDir, '.env'), env);
  applyEnvFile(resolve(repoRoot, '.env'), env);
}

loadWorkerEnv();
