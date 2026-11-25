import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../src/app.js';
import type { GoogleTokenClaims, GoogleTokenVerifier } from '../../src/modules/identity/google.js';
import { AppError } from '../../src/shared/app-error.js';

const TEST_EMAIL_DOMAIN = 'test-identity.example';

function uniqueSuffix(): string {
  return randomUUID().replace(/-/g, '').slice(0, 10);
}

let ipOctet = 10;
function nextTestIp(): string {
  ipOctet += 1;
  const a = Math.floor(ipOctet / 250) + 10;
  const b = (ipOctet % 250) + 1;
  return `10.0.${a}.${b}`;
}

function extractRefreshCookie(setCookieHeader: string | string[] | undefined): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  const line = headers.find(h => h.startsWith('tb_refresh='));
  if (!line) {
    throw new Error('Missing tb_refresh Set-Cookie header');
  }
  return line.split(';')[0]!;
}

function getSetCookieLine(setCookieHeader: string | string[] | undefined): string {
  const headers = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  return headers.find(h => h.startsWith('tb_refresh=')) ?? '';
}

describe('Identity module (FR-001..FR-007, FR-104, FR-105, NFR-005..NFR-007, AC-001, AC-020, AC-025)', () => {
  let app: FastifyInstance;
  let nextGoogleClaims: GoogleTokenClaims | Error = new AppError(
    'invalid_google_token',
    401,
    'Invalid Google ID token',
  );

  const mockGoogleVerifier: GoogleTokenVerifier = {
    async verify(idToken: string) {
      if (idToken === 'invalid-token') {
        throw new AppError('invalid_google_token', 401, 'Invalid Google ID token');
      }
      if (nextGoogleClaims instanceof Error) {
        throw nextGoogleClaims;
      }
      return nextGoogleClaims;
    },
  };

  async function cleanupTestData(): Promise<void> {
    const userIdsRes = await app.pg.query<{ id: string }>(
      `SELECT id FROM users WHERE email LIKE $1`,
      [`%@${TEST_EMAIL_DOMAIN}`],
    );
    const userIds = userIdsRes.rows.map(r => r.id);
    if (userIds.length > 0) {
      await app.pg.query(
        `DELETE FROM review_photos
         WHERE review_id IN (SELECT id FROM reviews WHERE user_id = ANY($1::uuid[]))`,
        [userIds],
      );
      await app.pg.query(
        `DELETE FROM reports WHERE reporter_id = ANY($1::uuid[])`,
        [userIds],
      );
      await app.pg.query(`DELETE FROM reviews WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await app.pg.query(
        `UPDATE live_trips SET current_stop_id = NULL WHERE user_id = ANY($1::uuid[])`,
        [userIds],
      );
      await app.pg.query(`DELETE FROM live_trips WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await app.pg.query(`DELETE FROM itineraries WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await app.pg.query(`UPDATE users SET avatar_upload_id = NULL WHERE id = ANY($1::uuid[])`, [userIds]);
      await app.pg.query(`DELETE FROM media_uploads WHERE user_id = ANY($1::uuid[])`, [userIds]);
      await app.pg.query(`DELETE FROM users WHERE id = ANY($1::uuid[])`, [userIds]);
    }
    await app.pg.query(`DELETE FROM places WHERE name LIKE 'Identity Test Place %'`);
  }

  beforeAll(async () => {
    app = await buildApp({
      logger: false,
      googleTokenVerifier: mockGoogleVerifier,
    });
    await app.ready();
    await cleanupTestData();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await cleanupTestData();
    await app.close();
  });

  async function registerUser(overrides: Partial<{
    email: string;
    password: string;
    username: string;
    displayName: string;
    remoteAddress: string;
  }> = {}) {
    const tag = uniqueSuffix();
    const payload = {
      email: overrides.email ?? `user_${tag}@${TEST_EMAIL_DOMAIN}`,
      password: overrides.password ?? 'StrongPass123!',
      username: overrides.username ?? `user_${tag}`,
      displayName: overrides.displayName ?? `User ${tag}`,
    };
    const res = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      remoteAddress: overrides.remoteAddress ?? nextTestIp(),
      payload,
    });
    return { res, payload };
  }

  describe('POST /v1/auth/register (FR-001, FR-104, NFR-005, AC-001, AC-025)', () => {
    it('registers a user, hashes password with Argon2id, sets tb_refresh cookie, and creates no auth_identities row', async () => {
      const tag = uniqueSuffix();
      const email = `Alice.${tag}@${TEST_EMAIL_DOMAIN}`;
      const { res } = await registerUser({
        email,
        username: `alice_${tag}`,
        displayName: 'Alice Goa',
      });

      expect(res.statusCode).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');

      const setCookie = getSetCookieLine(res.headers['set-cookie']);
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie).toContain('SameSite=Lax');
      expect(setCookie).toContain('Path=/v1/auth');
      expect(setCookie).toContain('Secure');

      const body = res.json();
      expect(body.expiresInS).toBe(900);
      expect(typeof body.accessToken).toBe('string');
      expect(body.user).toMatchObject({
        email: email.toLowerCase(),
        username: `alice_${tag}`,
        displayName: 'Alice Goa',
        avatarUrl: null,
        providers: ['password'],
      });

      const dbUser = await app.pg.query<{ password_hash: string }>(
        'SELECT password_hash FROM users WHERE id = $1',
        [body.user.id],
      );
      expect(dbUser.rows[0]?.password_hash).toMatch(/^\$argon2id\$v=19\$/);

      const dbIdentity = await app.pg.query(
        'SELECT 1 FROM auth_identities WHERE user_id = $1',
        [body.user.id],
      );
      expect(dbIdentity.rowCount).toBe(0);
    });

    it('rejects duplicate email (case-insensitive) with 409 email_taken and duplicate username with 409 username_taken', async () => {
      const tag = uniqueSuffix();
      const first = await registerUser({
        email: `dup_${tag}@${TEST_EMAIL_DOMAIN}`,
        username: `dup_${tag}`,
      });
      expect(first.res.statusCode).toBe(201);

      const dupEmail = await registerUser({
        email: `DUP_${tag}@${TEST_EMAIL_DOMAIN}`,
        username: `other_${tag}`,
      });
      expect(dupEmail.res.statusCode).toBe(409);
      expect(dupEmail.res.json().code).toBe('email_taken');

      const dupUsername = await registerUser({
        email: `other_${tag}@${TEST_EMAIL_DOMAIN}`,
        username: `dup_${tag}`,
      });
      expect(dupUsername.res.statusCode).toBe(409);
      expect(dupUsername.res.json().code).toBe('username_taken');
    });

    it('returns 400 validation_failed for invalid registration inputs', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: {
          email: 'not-an-email',
          password: 'short',
          username: 'Invalid-User',
          displayName: 'Test',
          extraField: 'nope',
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('validation_failed');
      expect(Array.isArray(res.json().errors)).toBe(true);
    });
  });

  describe('POST /v1/auth/login (FR-002, NFR-005, AC-001)', () => {
    it('logs in with valid credentials (case-insensitive email) and sets refresh cookie', async () => {
      const { payload } = await registerUser();

      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: {
          email: payload.email.toUpperCase(),
          password: payload.password,
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().user.email).toBe(payload.email.toLowerCase());
      expect(extractRefreshCookie(res.headers['set-cookie'])).toMatch(/^tb_refresh=/);
    });

    it('returns 401 invalid_credentials for wrong password, unknown email, and Google-only user', async () => {
      const { payload } = await registerUser();

      const wrongPass = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: payload.email, password: 'WrongPassword123' },
      });
      expect(wrongPass.statusCode).toBe(401);
      expect(wrongPass.json().code).toBe('invalid_credentials');

      const unknownEmail = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: `nobody_${uniqueSuffix()}@${TEST_EMAIL_DOMAIN}`, password: 'AnyPassword123' },
      });
      expect(unknownEmail.statusCode).toBe(401);
      expect(unknownEmail.json().code).toBe('invalid_credentials');

      // Google-only user
      const gTag = uniqueSuffix();
      nextGoogleClaims = {
        sub: `gsub_${gTag}`,
        email: `gonly_${gTag}@${TEST_EMAIL_DOMAIN}`,
        emailVerified: true,
        name: 'Google Only',
      };
      const gRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'valid-token' },
      });
      expect(gRes.statusCode).toBe(200);

      const gLogin = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: `gonly_${gTag}@${TEST_EMAIL_DOMAIN}`, password: 'AnyPassword123' },
      });
      expect(gLogin.statusCode).toBe(401);
      expect(gLogin.json().code).toBe('invalid_credentials');
    });

    it('returns 400 validation_failed on malformed login body', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: 'bad', password: '' },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().code).toBe('validation_failed');
    });
  });

  describe('POST /v1/auth/google (FR-003, FR-104, AC-001)', () => {
    it('creates a user on first sign-in with auto-generated unique username and handles collisions', async () => {
      const tag = uniqueSuffix();
      // Pre-occupy base username `gbase_<tag>` so collision logic runs
      const baseName = `gbase_${tag}`;
      await registerUser({ username: baseName });

      nextGoogleClaims = {
        sub: `sub_${tag}_1`,
        email: `${baseName}@${TEST_EMAIL_DOMAIN}`,
        emailVerified: true,
        name: 'Google Collide',
      };
      const first = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'valid-google-token' },
      });
      expect(first.statusCode).toBe(200);
      const user = first.json().user;
      expect(user.providers).toEqual(['google']);
      expect(user.avatarUrl).toBeNull();
      expect(user.username).not.toBe(baseName);
      expect(user.username).toMatch(/^[a-z0-9_]{3,30}$/);

      // Second sign-in returns the exact same user
      const second = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'valid-google-token' },
      });
      expect(second.statusCode).toBe(200);
      expect(second.json().user.id).toBe(user.id);
    });

    it('links Google identity by verified email when a password user already exists', async () => {
      const tag = uniqueSuffix();
      const email = `link_${tag}@${TEST_EMAIL_DOMAIN}`;
      const reg = await registerUser({ email, username: `link_${tag}` });
      const passwordUserId = reg.res.json().user.id;

      nextGoogleClaims = {
        sub: `sub_link_${tag}`,
        email,
        emailVerified: true,
        name: 'Linked User',
      };
      const googleRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'valid-link-token' },
      });

      expect(googleRes.statusCode).toBe(200);
      expect(googleRes.json().user.id).toBe(passwordUserId);
      expect(googleRes.json().user.providers).toEqual(['password', 'google']);
    });

    it('returns 401 invalid_google_token and 400 validation_failed appropriately', async () => {
      const invalid = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'invalid-token' },
      });
      expect(invalid.statusCode).toBe(401);
      expect(invalid.json().code).toBe('invalid_google_token');

      const badBody = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: '' },
      });
      expect(badBody.statusCode).toBe(400);
      expect(badBody.json().code).toBe('validation_failed');
    });
  });

  describe('POST /v1/auth/refresh and POST /v1/auth/logout (FR-005, AC-001)', () => {
    it('rotates refresh token, detects token reuse, revokes family, and logs out cleanly', async () => {
      const { res: regRes } = await registerUser();
      const cookie1 = extractRefreshCookie(regRes.headers['set-cookie']);

      // Rotate once
      const refresh1 = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: cookie1 },
      });
      expect(refresh1.statusCode).toBe(200);
      expect(refresh1.json().expiresInS).toBe(900);
      const cookie2 = extractRefreshCookie(refresh1.headers['set-cookie']);
      expect(cookie2).not.toBe(cookie1);

      // Reuse old cookie1 -> 401 token_reuse_detected + revokes family
      const reuse = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: cookie1 },
      });
      expect(reuse.statusCode).toBe(401);
      expect(reuse.json().code).toBe('token_reuse_detected');

      // Newer cookie2 in same family is now revoked too -> 401 invalid_refresh_token
      const afterRevoke = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: cookie2 },
      });
      expect(afterRevoke.statusCode).toBe(401);
      expect(afterRevoke.json().code).toBe('invalid_refresh_token');

      // Missing cookie -> 401 invalid_refresh_token
      const missingCookie = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
      });
      expect(missingCookie.statusCode).toBe(401);
      expect(missingCookie.json().code).toBe('invalid_refresh_token');
    });

    it('revokes refresh family and clears cookie on POST /v1/auth/logout', async () => {
      const { res: regRes } = await registerUser();
      const cookie = extractRefreshCookie(regRes.headers['set-cookie']);

      const logoutRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        headers: { cookie },
      });
      expect(logoutRes.statusCode).toBe(204);
      expect(getSetCookieLine(logoutRes.headers['set-cookie'])).toContain('tb_refresh=;');

      const refreshAfterLogout = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        remoteAddress: nextTestIp(),
        headers: { cookie },
      });
      expect(refreshAfterLogout.statusCode).toBe(401);
      expect(refreshAfterLogout.json().code).toBe('invalid_refresh_token');
    });

    it('enforces 10/min/IP rate limit on /v1/auth/* with 429 rate_limited (§2.8)', async () => {
      const attackerIp = nextTestIp();
      for (let i = 0; i < 10; i += 1) {
        const res = await app.inject({
          method: 'POST',
          url: '/v1/auth/login',
          remoteAddress: attackerIp,
          payload: { email: `nobody_${i}@${TEST_EMAIL_DOMAIN}`, password: 'WrongPassword123' },
        });
        expect(res.statusCode).toBe(401);
      }

      const limited = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        remoteAddress: attackerIp,
        payload: { email: `nobody_11@${TEST_EMAIL_DOMAIN}`, password: 'WrongPassword123' },
      });
      expect(limited.statusCode).toBe(429);
      expect(limited.json().code).toBe('rate_limited');
      expect(limited.headers['retry-after']).toBeDefined();
      expect(limited.headers['ratelimit-limit'] ?? limited.headers['x-ratelimit-limit']).toBeDefined();
    });
  });

  describe('GET /v1/me & PATCH /v1/me (FR-006, FR-104, FR-105, NFR-006, NFR-007, AC-020, AC-025)', () => {
    it('enforces authentication (401 unauthorized & 401 token_expired) and returns profile', async () => {
      const unauth = await app.inject({ method: 'GET', url: '/v1/me' });
      expect(unauth.statusCode).toBe(401);
      expect(unauth.json().code).toBe('unauthorized');

      const { res: regRes } = await registerUser();
      const { accessToken, user } = regRes.json();

      const expiredToken = app.jwt.sign({
        sub: user.id,
        exp: Math.floor(Date.now() / 1000) - 60,
      } as unknown as { sub: string; iat: number; exp: number });
      const expiredRes = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { authorization: `Bearer ${expiredToken}` },
      });
      expect(expiredRes.statusCode).toBe(401);
      expect(expiredRes.json().code).toBe('token_expired');

      const meRes = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.headers['cache-control']).toBe('no-store');
      expect(meRes.json()).toEqual(user);
    });

    it('updates displayName, username, and profile_image lifecycle (processing -> ready -> cleared)', async () => {
      const unauthPatch = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        payload: { displayName: 'No Auth' },
      });
      expect(unauthPatch.statusCode).toBe(401);
      expect(unauthPatch.json().code).toBe('unauthorized');

      const { res: reg1 } = await registerUser();
      const { accessToken, user } = reg1.json();

      const badPatch = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { username: 'INVALID!' },
      });
      expect(badPatch.statusCode).toBe(400);
      expect(badPatch.json().code).toBe('validation_failed');

      const otherUserTag = uniqueSuffix();
      await registerUser({ username: `taken_${otherUserTag}` });

      // Username conflict -> 409 username_taken
      const dupUsername = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { username: `taken_${otherUserTag}` },
      });
      expect(dupUsername.statusCode).toBe(409);
      expect(dupUsername.json().code).toBe('username_taken');

      // Insert a processing profile_image upload owned by caller
      const uploadId = randomUUID();
      await app.pg.query(
        `INSERT INTO media_uploads (id, user_id, purpose, status, content_type, size_bytes, s3_raw_key)
         VALUES ($1, $2, 'profile_image', 'processing', 'image/webp', 12345, $3)`,
        [uploadId, user.id, `uploads/raw/${uploadId}`],
      );

      // Attach while processing -> avatarUrl remains null until ready
      const patchProcessing = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {
          displayName: 'Updated Display',
          username: `updated_${uniqueSuffix()}`,
          avatarUploadId: uploadId,
        },
      });
      expect(patchProcessing.statusCode).toBe(200);
      expect(patchProcessing.json().displayName).toBe('Updated Display');
      expect(patchProcessing.json().avatarUrl).toBeNull();

      // Mark upload ready -> GET /v1/me exposes CDN avatarUrl
      await app.pg.query(
        `UPDATE media_uploads SET status = 'ready' WHERE id = $1`,
        [uploadId],
      );
      const meReady = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(meReady.statusCode).toBe(200);
      expect(meReady.json().avatarUrl).toContain(`/avatars/${uploadId}/medium.webp`);

      // Clear avatar -> queues/deletes old avatar objects
      const deleteSpy = vi.spyOn(app.storage, 'deleteObject').mockResolvedValue();
      const cleared = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { avatarUploadId: null },
      });
      expect(cleared.statusCode).toBe(200);
      expect(cleared.json().avatarUrl).toBeNull();
      expect(deleteSpy).toHaveBeenCalledWith(`avatars/${uploadId}/medium.webp`);
      expect(deleteSpy).toHaveBeenCalledWith(`avatars/${uploadId}/thumb.webp`);
    });

    it('rejects invalid uploads (wrong owner, wrong purpose, pending/rejected) with 422 invalid_upload (NFR-007, AC-020)', async () => {
      const { res: reg1 } = await registerUser();
      const { accessToken, user } = reg1.json();
      const { res: reg2 } = await registerUser();
      const otherUserId = reg2.json().user.id;

      const otherUploadId = randomUUID();
      await app.pg.query(
        `INSERT INTO media_uploads (id, user_id, purpose, status, content_type, size_bytes, s3_raw_key)
         VALUES ($1, $2, 'profile_image', 'ready', 'image/jpeg', 1000, $3)`,
        [otherUploadId, otherUserId, `uploads/raw/${otherUploadId}`],
      );

      const wrongOwner = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { avatarUploadId: otherUploadId },
      });
      expect(wrongOwner.statusCode).toBe(422);
      expect(wrongOwner.json().code).toBe('invalid_upload');

      const reviewUploadId = randomUUID();
      await app.pg.query(
        `INSERT INTO media_uploads (id, user_id, purpose, status, content_type, size_bytes, s3_raw_key)
         VALUES ($1, $2, 'review_photo', 'ready', 'image/jpeg', 1000, $3)`,
        [reviewUploadId, user.id, `uploads/raw/${reviewUploadId}`],
      );
      const wrongPurpose = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { avatarUploadId: reviewUploadId },
      });
      expect(wrongPurpose.statusCode).toBe(422);
      expect(wrongPurpose.json().code).toBe('invalid_upload');

      const pendingUploadId = randomUUID();
      await app.pg.query(
        `INSERT INTO media_uploads (id, user_id, purpose, status, content_type, size_bytes, s3_raw_key)
         VALUES ($1, $2, 'profile_image', 'pending_upload', 'image/jpeg', 1000, $3)`,
        [pendingUploadId, user.id, `uploads/raw/${pendingUploadId}`],
      );
      const notCompleted = await app.inject({
        method: 'PATCH',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { avatarUploadId: pendingUploadId },
      });
      expect(notCompleted.statusCode).toBe(422);
      expect(notCompleted.json().code).toBe('invalid_upload');
    });
  });

  describe('POST /v1/me/password (FR-006, NFR-005, NFR-007)', () => {
    it('changes password and revokes other refresh sessions while keeping current session active', async () => {
      const { res: regRes, payload } = await registerUser();
      const { accessToken } = regRes.json();
      const currentCookie = extractRefreshCookie(regRes.headers['set-cookie']);

      // Second login session
      const login2 = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: payload.email, password: payload.password },
      });
      const otherCookie = extractRefreshCookie(login2.headers['set-cookie']);

      const changeRes = await app.inject({
        method: 'POST',
        url: '/v1/me/password',
        headers: {
          authorization: `Bearer ${accessToken}`,
          cookie: currentCookie,
        },
        payload: {
          currentPassword: payload.password,
          newPassword: 'NewStrongPassword456!',
        },
      });
      expect(changeRes.statusCode).toBe(204);

      // Current session refresh still works
      const refreshCurrent = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: currentCookie },
      });
      expect(refreshCurrent.statusCode).toBe(200);

      // Other session was revoked
      const refreshOther = await app.inject({
        method: 'POST',
        url: '/v1/auth/refresh',
        headers: { cookie: otherCookie },
      });
      expect(refreshOther.statusCode).toBe(401);
      expect(refreshOther.json().code).toBe('invalid_refresh_token');

      // Login works with new password only
      const oldLogin = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: payload.email, password: payload.password },
      });
      expect(oldLogin.statusCode).toBe(401);

      const newLogin = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: payload.email, password: 'NewStrongPassword456!' },
      });
      expect(newLogin.statusCode).toBe(200);
    });

    it('returns 401 invalid_credentials for wrong current password and 409 no_password_set for Google-only accounts', async () => {
      const unauthPw = await app.inject({
        method: 'POST',
        url: '/v1/me/password',
        payload: { currentPassword: 'AnyPassword123', newPassword: 'NewStrongPassword456!' },
      });
      expect(unauthPw.statusCode).toBe(401);
      expect(unauthPw.json().code).toBe('unauthorized');

      const { res: regRes } = await registerUser();

      const shortNewPw = await app.inject({
        method: 'POST',
        url: '/v1/me/password',
        headers: { authorization: `Bearer ${regRes.json().accessToken}` },
        payload: { currentPassword: 'AnyPassword123', newPassword: 'short' },
      });
      expect(shortNewPw.statusCode).toBe(400);
      expect(shortNewPw.json().code).toBe('validation_failed');
      const wrongCurrent = await app.inject({
        method: 'POST',
        url: '/v1/me/password',
        headers: { authorization: `Bearer ${regRes.json().accessToken}` },
        payload: { currentPassword: 'WrongPassword', newPassword: 'NewStrongPassword456!' },
      });
      expect(wrongCurrent.statusCode).toBe(401);
      expect(wrongCurrent.json().code).toBe('invalid_credentials');

      const tag = uniqueSuffix();
      nextGoogleClaims = {
        sub: `sub_nopw_${tag}`,
        email: `nopw_${tag}@${TEST_EMAIL_DOMAIN}`,
        emailVerified: true,
        name: 'No Password',
      };
      const googleRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'valid-token' },
      });
      const noPw = await app.inject({
        method: 'POST',
        url: '/v1/me/password',
        headers: { authorization: `Bearer ${googleRes.json().accessToken}` },
        payload: { currentPassword: 'Anything123', newPassword: 'NewStrongPassword456!' },
      });
      expect(noPw.statusCode).toBe(409);
      expect(noPw.json().code).toBe('no_password_set');
    });
  });

  describe('DELETE /v1/me (FR-006, FR-007, NFR-007)', () => {
    it('validates password requirement, deletes user + related records, recomputes place ratings, and deletes media objects', async () => {
      const unauthDel = await app.inject({
        method: 'DELETE',
        url: '/v1/me',
        payload: {},
      });
      expect(unauthDel.statusCode).toBe(401);
      expect(unauthDel.json().code).toBe('unauthorized');

      const { res: regRes, payload } = await registerUser();
      const { accessToken, user } = regRes.json();

      // Missing password -> 400 validation_failed
      const missingPw = await app.inject({
        method: 'DELETE',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: {},
      });
      expect(missingPw.statusCode).toBe(400);
      expect(missingPw.json().code).toBe('validation_failed');

      // Wrong password -> 401 invalid_credentials
      const wrongPw = await app.inject({
        method: 'DELETE',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { password: 'WrongPassword123' },
      });
      expect(wrongPw.statusCode).toBe(401);
      expect(wrongPw.json().code).toBe('invalid_credentials');

      // Create another user who also reviews the same place
      const { res: otherReg } = await registerUser();
      const otherUserId = otherReg.json().user.id;

      // Seed place, itinerary, live trip, reviews (both users), and media upload
      const placeId = randomUUID();
      await app.pg.query(
        `INSERT INTO places (id, name, geom, tb_rating_avg, tb_review_count)
         VALUES ($1, $2, ST_SetSRID(ST_MakePoint(73.8278, 15.4909), 4326)::geography, 3.0, 2)`,
        [placeId, `Identity Test Place ${uniqueSuffix()}`],
      );

      const itineraryId = randomUUID();
      await app.pg.query(
        `INSERT INTO itineraries (id, user_id, title, start_lat, start_lng, start_date, radius_m, picks)
         VALUES ($1, $2, 'Goa Trip', 15.49, 73.82, '2026-12-01', 10000, '[]'::jsonb)`,
        [itineraryId, user.id],
      );

      const tripId = randomUUID();
      const stopId = randomUUID();
      await app.pg.query(
        `INSERT INTO live_trips (id, user_id, itinerary_id, day_no, status)
         VALUES ($1, $2, $3, 1, 'active')`,
        [tripId, user.id, itineraryId],
      );
      await app.pg.query(
        `INSERT INTO live_trip_stops (id, trip_id, place_id, position, status)
         VALUES ($1, $2, $3, 1, 'current')`,
        [stopId, tripId, placeId],
      );
      await app.pg.query(
        `UPDATE live_trips SET current_stop_id = $1 WHERE id = $2`,
        [stopId, tripId],
      );

      const uploadId = randomUUID();
      await app.pg.query(
        `INSERT INTO media_uploads (id, user_id, purpose, status, content_type, size_bytes, s3_raw_key)
         VALUES ($1, $2, 'review_photo', 'ready', 'image/webp', 2048, $3)`,
        [uploadId, user.id, `uploads/raw/${uploadId}`],
      );
      await app.pg.query(
        `INSERT INTO media_upload_variants (upload_id, name, s3_key, width, height, bytes)
         VALUES ($1, 'medium', $2, 960, 640, 1024)`,
        [uploadId, `photos/${uploadId}/medium.webp`],
      );

      const userReviewId = randomUUID();
      await app.pg.query(
        `INSERT INTO reviews (id, place_id, user_id, rating, body)
         VALUES ($1, $2, $3, 1, 'Deleting soon')`,
        [userReviewId, placeId, user.id],
      );
      await app.pg.query(
        `INSERT INTO review_photos (review_id, upload_id, sort_order)
         VALUES ($1, $2, 0)`,
        [userReviewId, uploadId],
      );
      await app.pg.query(
        `INSERT INTO reviews (place_id, user_id, rating, body)
         VALUES ($1, $2, 5, 'Remaining review')`,
        [placeId, otherUserId],
      );

      const deleteSpy = vi.spyOn(app.storage, 'deleteObject').mockResolvedValue();

      const delRes = await app.inject({
        method: 'DELETE',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
        payload: { password: payload.password },
      });
      expect(delRes.statusCode).toBe(204);
      expect(getSetCookieLine(delRes.headers['set-cookie'])).toContain('tb_refresh=;');

      // Storage cleanup called for raw + variant keys
      expect(deleteSpy).toHaveBeenCalledWith(`uploads/raw/${uploadId}`);
      expect(deleteSpy).toHaveBeenCalledWith(`photos/${uploadId}/medium.webp`);

      // Place aggregate recomputed to only the remaining user's 5-star review
      const placeRes = await app.pg.query<{ tb_review_count: number; tb_rating_avg: string }>(
        `SELECT tb_review_count, tb_rating_avg FROM places WHERE id = $1`,
        [placeId],
      );
      expect(placeRes.rows[0]?.tb_review_count).toBe(1);
      expect(Number(placeRes.rows[0]?.tb_rating_avg)).toBe(5);

      // Old JWT can no longer access /v1/me
      const meAfter = await app.inject({
        method: 'GET',
        url: '/v1/me',
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(meAfter.statusCode).toBe(401);
      expect(meAfter.json().code).toBe('unauthorized');
    });

    it('allows Google-only accounts to delete without password', async () => {
      const tag = uniqueSuffix();
      nextGoogleClaims = {
        sub: `sub_del_${tag}`,
        email: `delg_${tag}@${TEST_EMAIL_DOMAIN}`,
        emailVerified: true,
        name: 'Delete Google',
      };
      const googleRes = await app.inject({
        method: 'POST',
        url: '/v1/auth/google',
        payload: { idToken: 'valid-token' },
      });
      const delRes = await app.inject({
        method: 'DELETE',
        url: '/v1/me',
        headers: { authorization: `Bearer ${googleRes.json().accessToken}` },
        payload: {},
      });
      expect(delRes.statusCode).toBe(204);
    });
  });
});
