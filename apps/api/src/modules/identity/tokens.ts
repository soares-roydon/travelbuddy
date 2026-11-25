import { createHash, randomBytes } from 'node:crypto';

export const ACCESS_TOKEN_TTL_S = 900; // 15 minutes (§2.4)
export const REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60; // 30 days (§2.4)
export const REFRESH_COOKIE_NAME = 'tb_refresh';
export const REFRESH_COOKIE_PATH = '/v1/auth';

const ALPHANUM = 'abcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Hash an opaque refresh token for storage in `refresh_tokens.token_hash`.
 */
export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

/**
 * Generate a new opaque 32-byte refresh token and its SHA-256 hex digest.
 */
export function generateRefreshToken(): { rawToken: string; tokenHash: string } {
  const rawToken = randomBytes(32).toString('base64url');
  return {
    rawToken,
    tokenHash: hashRefreshToken(rawToken),
  };
}

/**
 * Derive a valid lowercase username base (`^[a-z0-9_]{3,30}$`) from an email address (FR-104).
 */
export function deriveUsernameBase(email: string): string {
  const atIndex = email.indexOf('@');
  const localPart = (atIndex >= 0 ? email.slice(0, atIndex) : email).toLowerCase();

  let sanitized = localPart
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (sanitized.length === 0) {
    sanitized = 'user';
  } else if (sanitized.length < 3) {
    sanitized = `user_${sanitized}`;
  }

  return sanitized.slice(0, 30);
}

function randomAlphanumericSuffix(length: number): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += ALPHANUM[bytes[i]! % ALPHANUM.length];
  }
  return out;
}

/**
 * Build candidate usernames for first-time Google sign-in, appending random suffixes on collision.
 */
export function buildUsernameCandidates(email: string, extraSuffixAttempts = 6): string[] {
  const base = deriveUsernameBase(email);
  const candidates = [base];
  const prefix = base.slice(0, 23);

  for (let i = 0; i < extraSuffixAttempts; i += 1) {
    candidates.push(`${prefix}_${randomAlphanumericSuffix(6)}`);
  }

  return candidates;
}
