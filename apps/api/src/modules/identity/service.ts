import { randomUUID } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type {
  AuthResult,
  LoginBody,
  RegisterBody,
  UpdateMeBody,
  User,
} from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';
import type { StorageClient } from '../../plugins/storage.js';
import type { GoogleTokenVerifier } from './google.js';
import { hashPassword, verifyDummyPassword, verifyPassword } from './password.js';
import { IdentityRepo } from './repo.js';
import {
  ACCESS_TOKEN_TTL_S,
  REFRESH_TOKEN_TTL_S,
  buildUsernameCandidates,
  generateRefreshToken,
  hashRefreshToken,
} from './tokens.js';

export interface AuthSessionResult {
  auth: AuthResult;
  refreshToken: string;
}

export interface RefreshSessionResult {
  accessToken: string;
  expiresInS: number;
  refreshToken: string;
}

export interface IdentityServiceDeps {
  repo: IdentityRepo;
  storage: StorageClient;
  googleVerifier: GoogleTokenVerifier;
  signAccessToken: (userId: string) => string;
  logger: FastifyBaseLogger;
}

export class IdentityService {
  constructor(private readonly deps: IdentityServiceDeps) {}

  private async issueSession(user: User): Promise<AuthSessionResult> {
    const { rawToken, tokenHash } = generateRefreshToken();
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_S * 1000);

    await this.deps.repo.createRefreshToken({
      userId: user.id,
      tokenHash,
      familyId,
      expiresAt,
    });

    const accessToken = this.deps.signAccessToken(user.id);
    return {
      auth: {
        user,
        accessToken,
        expiresInS: ACCESS_TOKEN_TTL_S,
      },
      refreshToken: rawToken,
    };
  }

  private async deleteStorageObjectsBestEffort(keys: string[]): Promise<void> {
    if (keys.length === 0) return;

    const results = await Promise.allSettled(
      keys.map(key => this.deps.storage.deleteObject(key)),
    );
    for (let i = 0; i < results.length; i += 1) {
      const outcome = results[i]!;
      if (outcome.status === 'rejected') {
        this.deps.logger.warn(
          { err: outcome.reason, key: keys[i] },
          'failed to delete old media object from storage',
        );
      }
    }
  }

  async register(body: RegisterBody): Promise<AuthSessionResult> {
    const email = body.email.trim().toLowerCase();
    const username = body.username.toLowerCase();
    const displayName = body.displayName.trim();

    if (displayName.length === 0) {
      throw new AppError('validation_failed', 400, 'body/displayName must not be blank', {
        errors: [{ path: '/displayName', message: 'must not be blank' }],
      });
    }

    const passwordHash = await hashPassword(body.password);
    const user = await this.deps.repo.createPasswordUser({
      email,
      username,
      displayName,
      passwordHash,
    });

    return this.issueSession(user);
  }

  async login(body: LoginBody): Promise<AuthSessionResult> {
    const email = body.email.trim().toLowerCase();
    const record = await this.deps.repo.findUserByEmail(email);

    if (!record || record.passwordHash === null) {
      await verifyDummyPassword(body.password);
      throw new AppError('invalid_credentials', 401, 'Invalid email or password');
    }

    const matches = await verifyPassword(body.password, record.passwordHash);
    if (!matches) {
      throw new AppError('invalid_credentials', 401, 'Invalid email or password');
    }

    return this.issueSession(record.user);
  }

  async loginWithGoogle(idToken: string): Promise<AuthSessionResult> {
    const claims = await this.deps.googleVerifier.verify(idToken);
    const usernameCandidates = buildUsernameCandidates(claims.email);
    const fallbackDisplayName = usernameCandidates[0]!;
    const displayName = (claims.name ?? fallbackDisplayName).slice(0, 50);

    const user = await this.deps.repo.findOrCreateGoogleUser({
      providerId: claims.sub,
      email: claims.email,
      displayName,
      usernameCandidates,
    });

    return this.issueSession(user);
  }

  async refresh(rawRefreshToken: string | undefined): Promise<RefreshSessionResult> {
    if (!rawRefreshToken) {
      throw new AppError('invalid_refresh_token', 401, 'Missing refresh token');
    }

    const tokenHash = hashRefreshToken(rawRefreshToken);
    const nextToken = generateRefreshToken();
    const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_S * 1000);

    const outcome = await this.deps.repo.rotateRefreshToken({
      tokenHash,
      newTokenHash: nextToken.tokenHash,
      newExpiresAt,
    });

    if (outcome.status === 'reuse_detected') {
      throw new AppError('token_reuse_detected', 401, 'Refresh token reuse detected; session family revoked');
    }

    if (outcome.status === 'invalid') {
      throw new AppError('invalid_refresh_token', 401, 'Invalid, expired, or revoked refresh token');
    }

    const accessToken = this.deps.signAccessToken(outcome.userId);
    return {
      accessToken,
      expiresInS: ACCESS_TOKEN_TTL_S,
      refreshToken: nextToken.rawToken,
    };
  }

  async logout(rawRefreshToken: string | undefined): Promise<void> {
    if (!rawRefreshToken) return;
    const tokenHash = hashRefreshToken(rawRefreshToken);
    await this.deps.repo.revokeRefreshTokenFamilyByHash(tokenHash);
  }

  async getMe(userId: string): Promise<User> {
    const record = await this.deps.repo.findUserById(userId);
    if (!record) {
      throw new AppError('unauthorized', 401, 'User account not found');
    }
    return record.user;
  }

  async updateMe(userId: string, body: UpdateMeBody): Promise<User> {
    let normalizedDisplayName: string | undefined;
    if (body.displayName !== undefined) {
      normalizedDisplayName = body.displayName.trim();
      if (normalizedDisplayName.length === 0) {
        throw new AppError('validation_failed', 400, 'body/displayName must not be blank', {
          errors: [{ path: '/displayName', message: 'must not be blank' }],
        });
      }
    }

    const result = await this.deps.repo.updateProfile(userId, {
      displayName: normalizedDisplayName,
      username: body.username !== undefined ? body.username.toLowerCase() : undefined,
      avatarUploadId: body.avatarUploadId,
    });

    if (!result) {
      throw new AppError('unauthorized', 401, 'User account not found');
    }

    await this.deleteStorageObjectsBestEffort(result.keysToDelete);
    return result.user;
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    rawRefreshToken: string | undefined,
  ): Promise<void> {
    const record = await this.deps.repo.findUserById(userId);
    if (!record) {
      throw new AppError('unauthorized', 401, 'User account not found');
    }

    if (record.passwordHash === null) {
      throw new AppError('no_password_set', 409, 'Account does not have a password set');
    }

    const matches = await verifyPassword(currentPassword, record.passwordHash);
    if (!matches) {
      throw new AppError('invalid_credentials', 401, 'Current password is incorrect');
    }

    const newPasswordHash = await hashPassword(newPassword);
    const keepTokenHash = rawRefreshToken ? hashRefreshToken(rawRefreshToken) : null;
    await this.deps.repo.updatePasswordAndRevokeOtherTokens(
      userId,
      newPasswordHash,
      keepTokenHash,
    );
  }

  async deleteMe(userId: string, password: string | undefined): Promise<void> {
    const record = await this.deps.repo.findUserById(userId);
    if (!record) {
      throw new AppError('unauthorized', 401, 'User account not found');
    }

    if (record.passwordHash !== null) {
      if (!password) {
        throw new AppError('validation_failed', 400, 'Password is required for password accounts', {
          errors: [{ path: '/password', message: 'Password is required for password accounts' }],
        });
      }
      const matches = await verifyPassword(password, record.passwordHash);
      if (!matches) {
        throw new AppError('invalid_credentials', 401, 'Incorrect password');
      }
    }

    const deleted = await this.deps.repo.deleteUserAccount(userId);
    if (!deleted) {
      throw new AppError('unauthorized', 401, 'User account not found');
    }

    await this.deleteStorageObjectsBestEffort(deleted.keysToDelete);
  }
}
