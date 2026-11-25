import * as crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import {
  hashPassword,
  verifyDummyPassword,
  verifyPassword,
} from '../../src/modules/identity/password.js';
import {
  buildUsernameCandidates,
  deriveUsernameBase,
  generateRefreshToken,
  hashRefreshToken,
} from '../../src/modules/identity/tokens.js';
import { verifyGoogleJwtWithJwks } from '../../src/modules/identity/google.js';

function signRs256Jwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
): string {
  const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = Buffer.from(`${headerB64}.${payloadB64}`, 'utf8');
  const signature = crypto.sign('RSA-SHA256', signingInput, privateKey).toString('base64url');
  return `${headerB64}.${payloadB64}.${signature}`;
}

describe('Identity pure helpers (unit)', () => {
  describe('Argon2id password hashing (NFR-005)', () => {
    it('hashes passwords as Argon2id PHC strings and verifies matching passwords', async () => {
      const hash = await hashPassword('correct-horse-battery');
      expect(hash.startsWith('$argon2id$v=19$')).toBe(true);
      expect(hash).not.toContain('correct-horse-battery');

      await expect(verifyPassword('correct-horse-battery', hash)).resolves.toBe(true);
      await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false);
    });

    it('rejects malformed PHC strings and executes dummy verification safely', async () => {
      await expect(verifyPassword('anything1234', 'not-a-phc-string')).resolves.toBe(false);
      await expect(verifyDummyPassword('anything1234')).resolves.toBeUndefined();
    });
  });

  describe('Refresh tokens and username derivation (FR-104)', () => {
    it('generates unique opaque refresh tokens with deterministic SHA-256 hashes', () => {
      const a = generateRefreshToken();
      const b = generateRefreshToken();
      expect(a.rawToken).not.toBe(b.rawToken);
      expect(a.tokenHash).toBe(hashRefreshToken(a.rawToken));
      expect(a.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    });

    it('derives valid lowercase usernames from arbitrary emails (FR-104)', () => {
      expect(deriveUsernameBase('Alice.Smith+goa@Example.COM')).toBe('alice_smith_goa');
      expect(deriveUsernameBase('ab@example.com')).toBe('user_ab');
      expect(deriveUsernameBase('!!!@example.com')).toBe('user');
      expect(deriveUsernameBase('a'.repeat(45) + '@example.com')).toHaveLength(30);

      const candidates = buildUsernameCandidates('Alice.Smith@example.com', 4);
      expect(candidates).toHaveLength(5);
      expect(candidates[0]).toBe('alice_smith');
      for (const candidate of candidates) {
        expect(candidate).toMatch(/^[a-z0-9_]{3,30}$/);
      }
      expect(new Set(candidates).size).toBe(candidates.length);
    });
  });

  describe('Google RS256 ID token verifier (FR-003)', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
    });
    const publicJwk = publicKey.export({ format: 'jwk' }) as crypto.JsonWebKey;
    const clientId = 'test-google-client-id.apps.googleusercontent.com';
    const nowS = 1_800_000_000;

    const getJwkByKid = async (kid: string) => (kid === 'test-kid-1' ? publicJwk : null);

    it('accepts a valid Google ID token and normalizes email', async () => {
      const token = signRs256Jwt(
        { alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' },
        {
          iss: 'https://accounts.google.com',
          aud: clientId,
          sub: 'google-sub-123',
          email: 'Traveler@Example.COM',
          email_verified: true,
          name: 'Goa Traveler',
          exp: nowS + 600,
        },
        privateKey,
      );

      const claims = await verifyGoogleJwtWithJwks(token, getJwkByKid, clientId, nowS);
      expect(claims).toEqual({
        sub: 'google-sub-123',
        email: 'traveler@example.com',
        emailVerified: true,
        name: 'Goa Traveler',
      });
    });

    it('rejects expired, wrong-aud, wrong-iss, unverified email, unknown kid, and tampered tokens', async () => {
      const basePayload = {
        iss: 'accounts.google.com',
        aud: clientId,
        sub: 'google-sub-123',
        email: 'traveler@example.com',
        email_verified: true,
        exp: nowS + 600,
      };

      const expired = signRs256Jwt(
        { alg: 'RS256', kid: 'test-kid-1' },
        { ...basePayload, exp: nowS - 1 },
        privateKey,
      );
      await expect(verifyGoogleJwtWithJwks(expired, getJwkByKid, clientId, nowS))
        .rejects.toMatchObject({ code: 'invalid_google_token', statusCode: 401 });

      const wrongAud = signRs256Jwt(
        { alg: 'RS256', kid: 'test-kid-1' },
        { ...basePayload, aud: 'other-client' },
        privateKey,
      );
      await expect(verifyGoogleJwtWithJwks(wrongAud, getJwkByKid, clientId, nowS))
        .rejects.toMatchObject({ code: 'invalid_google_token', statusCode: 401 });

      const wrongIss = signRs256Jwt(
        { alg: 'RS256', kid: 'test-kid-1' },
        { ...basePayload, iss: 'https://evil.example.com' },
        privateKey,
      );
      await expect(verifyGoogleJwtWithJwks(wrongIss, getJwkByKid, clientId, nowS))
        .rejects.toMatchObject({ code: 'invalid_google_token', statusCode: 401 });

      const unverified = signRs256Jwt(
        { alg: 'RS256', kid: 'test-kid-1' },
        { ...basePayload, email_verified: false },
        privateKey,
      );
      await expect(verifyGoogleJwtWithJwks(unverified, getJwkByKid, clientId, nowS))
        .rejects.toMatchObject({ code: 'invalid_google_token', statusCode: 401 });

      const unknownKid = signRs256Jwt(
        { alg: 'RS256', kid: 'missing-kid' },
        basePayload,
        privateKey,
      );
      await expect(verifyGoogleJwtWithJwks(unknownKid, getJwkByKid, clientId, nowS))
        .rejects.toMatchObject({ code: 'invalid_google_token', statusCode: 401 });

      const valid = signRs256Jwt({ alg: 'RS256', kid: 'test-kid-1' }, basePayload, privateKey);
      const parts = valid.split('.');
      const tampered = `${parts[0]}.${parts[1]}.${parts[2]!.slice(0, -2)}aa`;
      await expect(verifyGoogleJwtWithJwks(tampered, getJwkByKid, clientId, nowS))
        .rejects.toMatchObject({ code: 'invalid_google_token', statusCode: 401 });
    });
  });
});
