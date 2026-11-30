import * as crypto from 'node:crypto';
import * as https from 'node:https';
import { AppError } from '../../shared/app-error.js';

export interface GoogleTokenClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
}

export interface GoogleTokenVerifier {
  verify(idToken: string): Promise<GoogleTokenClaims>;
}

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const DEFAULT_JWKS_TTL_MS = 60 * 60 * 1000;

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface GoogleJwtPayload {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  exp?: unknown;
  nbf?: unknown;
  name?: unknown;
}

interface GoogleJwksResponse {
  keys?: Array<crypto.JsonWebKey & { kid?: string }>;
}

function fetchGoogleJwks(): Promise<{ body: GoogleJwksResponse; cacheControl: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(GOOGLE_JWKS_URL, { timeout: 10_000 }, (res) => {
      const status = res.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        res.resume();
        reject(new Error(`Failed to fetch Google JWKS: ${status}`));
        return;
      }

      const rawHeader = res.headers['cache-control'];
      const cacheControl = Array.isArray(rawHeader) ? rawHeader.join(', ') : (rawHeader ?? '');

      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer | string) => {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      });
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            body: JSON.parse(text) as GoogleJwksResponse,
            cacheControl,
          });
        } catch (err) {
          reject(err);
        }
      });
      res.on('error', reject);
    });

    req.on('timeout', () => {
      req.destroy(new Error('Timed out fetching Google JWKS'));
    });
    req.on('error', reject);
  });
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

function invalidGoogleTokenError(): AppError {
  return new AppError('invalid_google_token', 401, 'Google ID token failed verification');
}

/**
 * Pure Google RS256 ID token verification against a JWK lookup function (FR-003, §4.2).
 */
export async function verifyGoogleJwtWithJwks(
  idToken: string,
  getJwkByKid: (kid: string) => Promise<crypto.JsonWebKey | null>,
  expectedClientId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<GoogleTokenClaims> {
  if (!expectedClientId) {
    throw invalidGoogleTokenError();
  }

  const segments = idToken.split('.');
  if (segments.length !== 3 || !segments[0] || !segments[1] || !segments[2]) {
    throw invalidGoogleTokenError();
  }

  const [headerB64, payloadB64, signatureB64] = segments;
  const header = decodeBase64UrlJson<JwtHeader>(headerB64);
  const payload = decodeBase64UrlJson<GoogleJwtPayload>(payloadB64);
  if (!header || !payload) {
    throw invalidGoogleTokenError();
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
    throw invalidGoogleTokenError();
  }

  const jwk = await getJwkByKid(header.kid);
  if (!jwk) {
    throw invalidGoogleTokenError();
  }

  let signatureValid = false;
  try {
    const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
    const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
    const signature = Buffer.from(signatureB64, 'base64url');
    signatureValid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    throw invalidGoogleTokenError();
  }

  if (typeof payload.iss !== 'string' || !VALID_ISSUERS.has(payload.iss)) {
    throw invalidGoogleTokenError();
  }

  if (payload.aud !== expectedClientId) {
    throw invalidGoogleTokenError();
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || payload.exp <= nowSeconds) {
    throw invalidGoogleTokenError();
  }

  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSeconds + 60) {
      throw invalidGoogleTokenError();
    }
  }

  if (payload.email_verified !== true) {
    throw invalidGoogleTokenError();
  }

  if (typeof payload.sub !== 'string' || payload.sub.length === 0) {
    throw invalidGoogleTokenError();
  }

  if (typeof payload.email !== 'string' || !payload.email.includes('@')) {
    throw invalidGoogleTokenError();
  }

  const normalizedName = typeof payload.name === 'string' && payload.name.trim().length > 0
    ? payload.name.trim()
    : undefined;

  return {
    sub: payload.sub,
    email: payload.email.trim().toLowerCase(),
    emailVerified: true,
    name: normalizedName,
  };
}

/**
 * Production Google ID token verifier backed by Google's JWKS endpoint with in-memory caching.
 */
export function createGoogleTokenVerifier(clientId = process.env.GOOGLE_CLIENT_ID ?? ''): GoogleTokenVerifier {
  let cachedKeys = new Map<string, crypto.JsonWebKey>();
  let cacheExpiresAtMs = 0;

  async function refreshJwks(): Promise<void> {
    const { body, cacheControl } = await fetchGoogleJwks();
    const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
    const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : DEFAULT_JWKS_TTL_MS;

    const nextKeys = new Map<string, crypto.JsonWebKey>();
    for (const key of body.keys ?? []) {
      if (typeof key.kid === 'string' && key.kid.length > 0) {
        nextKeys.set(key.kid, key);
      }
    }

    cachedKeys = nextKeys;
    cacheExpiresAtMs = Date.now() + ttlMs;
  }

  async function getJwkByKid(kid: string): Promise<crypto.JsonWebKey | null> {
    if (Date.now() >= cacheExpiresAtMs || !cachedKeys.has(kid)) {
      try {
        await refreshJwks();
      } catch {
        return cachedKeys.get(kid) ?? null;
      }
    }
    return cachedKeys.get(kid) ?? null;
  }

  return {
    verify(idToken: string) {
      return verifyGoogleJwtWithJwks(idToken, getJwkByKid, clientId);
    },
  };
}
