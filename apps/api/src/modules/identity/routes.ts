import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import {
  AuthResultSchema,
  ChangePasswordBodySchema,
  DeleteMeBodySchema,
  GoogleAuthBodySchema,
  LoginBodySchema,
  ProblemDetailsSchema,
  RefreshResultSchema,
  RegisterBodySchema,
  UpdateMeBodySchema,
  UserSchema,
} from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';
import { createGoogleTokenVerifier, type GoogleTokenVerifier } from './google.js';
import { IdentityRepo } from './repo.js';
import { IdentityService } from './service.js';
import {
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  REFRESH_TOKEN_TTL_S,
} from './tokens.js';

export interface IdentityRoutesOptions {
  googleTokenVerifier?: GoogleTokenVerifier;
}

function buildRateLimitError(_request: FastifyRequest, context: { after: string }) {
  return new AppError(
    'rate_limited',
    429,
    `Rate limit exceeded, retry in ${context.after}`,
  );
}

const AUTH_RATE_LIMIT = {
  max: 10,
  timeWindow: '1 minute',
  errorResponseBuilder: buildRateLimitError,
};

const USER_RATE_LIMIT = {
  max: 120,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  keyGenerator: (request: FastifyRequest) => request.user?.id ?? request.ip,
  errorResponseBuilder: buildRateLimitError,
};

export const identityRoutes: FastifyPluginAsync<IdentityRoutesOptions> = async (app, opts) => {
  const typedApp = app.withTypeProvider<TypeBoxTypeProvider>();

  const cdnBaseUrl = (process.env.CDN_BASE_URL ?? 'https://cdn.travelbuddy.example').replace(/\/+$/, '');
  const cookieSecure = process.env.COOKIE_SECURE !== 'false';
  const cookieSameSite: 'lax' | 'none' =
    cookieSecure && process.env.COOKIE_SAME_SITE === 'none' ? 'none' : 'lax';

  const repo = new IdentityRepo(app.pg, cdnBaseUrl);
  const service = new IdentityService({
    repo,
    storage: app.storage,
    googleVerifier: opts.googleTokenVerifier ?? createGoogleTokenVerifier(),
    signAccessToken: (userId: string) =>
      app.jwt.sign({ sub: userId } as unknown as { sub: string; iat: number; exp: number }),
    logger: app.log,
  });

  function setRefreshCookie(reply: FastifyReply, refreshToken: string): void {
    reply.setCookie(REFRESH_COOKIE_NAME, refreshToken, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: cookieSameSite,
      path: REFRESH_COOKIE_PATH,
      maxAge: REFRESH_TOKEN_TTL_S,
    });
  }

  function clearRefreshCookie(reply: FastifyReply): void {
    reply.clearCookie(REFRESH_COOKIE_NAME, {
      httpOnly: true,
      secure: cookieSecure,
      sameSite: cookieSameSite,
      path: REFRESH_COOKIE_PATH,
    });
  }

  // §2.10: All identity responses are non-cacheable
  typedApp.addHook('onSend', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  // FR-001, FR-104, NFR-005, AC-001, AC-025 — Register with email, password, username, displayName
  typedApp.post('/v1/auth/register', {
    config: { rateLimit: AUTH_RATE_LIMIT },
    schema: {
      body: RegisterBodySchema,
      response: {
        201: AuthResultSchema,
        400: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const { auth, refreshToken } = await service.register(request.body);
    setRefreshCookie(reply, refreshToken);
    return reply.status(201).send(auth);
  });

  // FR-002, NFR-005, AC-001 — Sign in with email and password
  typedApp.post('/v1/auth/login', {
    config: { rateLimit: AUTH_RATE_LIMIT },
    schema: {
      body: LoginBodySchema,
      response: {
        200: AuthResultSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const { auth, refreshToken } = await service.login(request.body);
    setRefreshCookie(reply, refreshToken);
    return reply.status(200).send(auth);
  });

  // FR-003, FR-104, AC-001 — Sign in with Google ID token
  typedApp.post('/v1/auth/google', {
    config: { rateLimit: AUTH_RATE_LIMIT },
    schema: {
      body: GoogleAuthBodySchema,
      response: {
        200: AuthResultSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const { auth, refreshToken } = await service.loginWithGoogle(request.body.idToken);
    setRefreshCookie(reply, refreshToken);
    return reply.status(200).send(auth);
  });

  // §2.4, §4.2, NFR-006 — Rotate opaque refresh token and detect reuse
  typedApp.post('/v1/auth/refresh', {
    config: { rateLimit: AUTH_RATE_LIMIT },
    schema: {
      response: {
        200: RefreshResultSchema,
        401: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const rawRefreshToken = request.cookies?.[REFRESH_COOKIE_NAME];
    try {
      const result = await service.refresh(rawRefreshToken);
      setRefreshCookie(reply, result.refreshToken);
      return reply.status(200).send({
        accessToken: result.accessToken,
        expiresInS: result.expiresInS,
      });
    } catch (err) {
      clearRefreshCookie(reply);
      throw err;
    }
  });

  // FR-005, AC-001 — Sign out (revoke refresh token family & clear cookie)
  typedApp.post('/v1/auth/logout', {
    config: { rateLimit: AUTH_RATE_LIMIT },
    schema: {
      response: {
        204: Type.Null(),
      },
    },
  }, async (request, reply) => {
    const rawRefreshToken = request.cookies?.[REFRESH_COOKIE_NAME];
    await service.logout(rawRefreshToken);
    clearRefreshCookie(reply);
    return reply.status(204).send(null);
  });

  // FR-006, FR-104, FR-105, NFR-006, AC-020, AC-025 — Get current user profile
  typedApp.get('/v1/me', {
    preHandler: [app.authenticate],
    config: { rateLimit: USER_RATE_LIMIT },
    schema: {
      response: {
        200: UserSchema,
        401: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.getMe(request.user.id);
  });

  // FR-006, FR-104, FR-105, NFR-007, AC-020, AC-025 — Update profile (displayName, username, avatarUploadId)
  typedApp.patch('/v1/me', {
    preHandler: [app.authenticate],
    config: { rateLimit: USER_RATE_LIMIT },
    schema: {
      body: UpdateMeBodySchema,
      response: {
        200: UserSchema,
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
        422: ProblemDetailsSchema,
      },
    },
  }, async (request) => {
    return service.updateMe(request.user.id, request.body);
  });

  // FR-006, NFR-005, NFR-007 — Change password and revoke other refresh sessions
  typedApp.post('/v1/me/password', {
    preHandler: [app.authenticate],
    config: { rateLimit: USER_RATE_LIMIT },
    schema: {
      body: ChangePasswordBodySchema,
      response: {
        204: Type.Null(),
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
        409: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    const rawRefreshToken = request.cookies?.[REFRESH_COOKIE_NAME];
    await service.changePassword(
      request.user.id,
      request.body.currentPassword,
      request.body.newPassword,
      rawRefreshToken,
    );
    return reply.status(204).send(null);
  });

  // FR-006, FR-007, NFR-007 — Delete own account, itineraries, trips, reviews, media
  typedApp.delete('/v1/me', {
    preHandler: [app.authenticate],
    config: { rateLimit: USER_RATE_LIMIT },
    schema: {
      body: DeleteMeBodySchema,
      response: {
        204: Type.Null(),
        400: ProblemDetailsSchema,
        401: ProblemDetailsSchema,
      },
    },
  }, async (request, reply) => {
    await service.deleteMe(request.user.id, request.body.password);
    clearRefreshCookie(reply);
    return reply.status(204).send(null);
  });
};
