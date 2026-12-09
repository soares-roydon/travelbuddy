import type { Pool, PoolClient } from 'pg';
import type { User } from '@travelbuddy/contracts';
import { AppError } from '../../shared/app-error.js';

export type AuthProvider = 'password' | 'google';

export interface UserWithAuthRow {
  user: User;
  passwordHash: string | null;
}

export type RotateRefreshTokenResult =
  | { status: 'rotated'; userId: string }
  | { status: 'reuse_detected' }
  | { status: 'invalid' };

export interface UpdateProfileInput {
  displayName?: string;
  username?: string;
  avatarUploadId?: string | null;
}

export interface UpdateProfileResult {
  user: User;
  keysToDelete: string[];
}

export interface DeleteAccountResult {
  keysToDelete: string[];
}

interface RawUserRow {
  id: string;
  email: string;
  username: string;
  display_name: string;
  password_hash: string | null;
  avatar_upload_id: string | null;
  avatar_status: string | null;
  created_at: Date;
  oauth_providers: string[] | null;
}

interface PgErrorLike {
  code?: string;
  constraint?: string;
}

function asPgError(err: unknown): PgErrorLike {
  if (typeof err === 'object' && err !== null) {
    return err as PgErrorLike;
  }
  return {};
}

function mapUserRow(row: RawUserRow, cdnBaseUrl: string): UserWithAuthRow {
  const providers: AuthProvider[] = [];
  if (row.password_hash !== null) {
    providers.push('password');
  }
  for (const provider of row.oauth_providers ?? []) {
    if (provider === 'google' && !providers.includes('google')) {
      providers.push('google');
    }
  }

  const avatarUrl =
    row.avatar_upload_id !== null && row.avatar_status === 'ready'
      ? `${cdnBaseUrl}/avatars/${row.avatar_upload_id}/medium.webp`
      : null;

  return {
    user: {
      id: row.id,
      email: row.email,
      username: row.username,
      displayName: row.display_name,
      avatarUrl,
      providers,
      createdAt: row.created_at.toISOString(),
    },
    passwordHash: row.password_hash,
  };
}

const USER_SELECT_SQL = `
  SELECT
    u.id,
    u.email,
    u.username,
    u.display_name,
    u.password_hash,
    u.avatar_upload_id,
    mu.status AS avatar_status,
    u.created_at,
    COALESCE(
      ARRAY_AGG(ai.provider ORDER BY ai.provider) FILTER (WHERE ai.provider IS NOT NULL),
      '{}'::text[]
    ) AS oauth_providers
  FROM users u
  LEFT JOIN media_uploads mu ON mu.id = u.avatar_upload_id
  LEFT JOIN auth_identities ai ON ai.user_id = u.id
`;

export class IdentityRepo {
  constructor(
    private readonly pool: Pool,
    private readonly cdnBaseUrl: string,
  ) {}

  private async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  private async queryUserById(client: Pool | PoolClient, userId: string): Promise<UserWithAuthRow | null> {
    const res = await client.query<RawUserRow>(
      `${USER_SELECT_SQL}
       WHERE u.id = $1
       GROUP BY u.id, mu.status`,
      [userId],
    );
    const row = res.rows[0];
    return row ? mapUserRow(row, this.cdnBaseUrl) : null;
  }

  async findUserById(userId: string): Promise<UserWithAuthRow | null> {
    return this.queryUserById(this.pool, userId);
  }

  async findUserByEmail(email: string): Promise<UserWithAuthRow | null> {
    const res = await this.pool.query<RawUserRow>(
      `${USER_SELECT_SQL}
       WHERE u.email = $1
       GROUP BY u.id, mu.status`,
      [email],
    );
    const row = res.rows[0];
    return row ? mapUserRow(row, this.cdnBaseUrl) : null;
  }

  async createPasswordUser(input: {
    email: string;
    username: string;
    displayName: string;
    passwordHash: string;
  }): Promise<User> {
    try {
      const res = await this.pool.query<{
        id: string;
        email: string;
        username: string;
        display_name: string;
        created_at: Date;
      }>(
        `INSERT INTO users (email, username, display_name, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, username, display_name, created_at`,
        [input.email, input.username, input.displayName, input.passwordHash],
      );

      const row = res.rows[0]!;
      return {
        id: row.id,
        email: row.email,
        username: row.username,
        displayName: row.display_name,
        avatarUrl: null,
        providers: ['password'],
        createdAt: row.created_at.toISOString(),
      };
    } catch (err) {
      const pgErr = asPgError(err);
      if (pgErr.code === '23505') {
        if (pgErr.constraint === 'users_email_uniq') {
          throw new AppError('email_taken', 409, 'Email is already registered');
        }
        if (pgErr.constraint === 'users_username_uniq') {
          throw new AppError('username_taken', 409, 'Username is already taken');
        }
      }
      throw err;
    }
  }

  async findOrCreateGoogleUser(input: {
    providerId: string;
    email: string;
    displayName: string;
    usernameCandidates: string[];
  }): Promise<User> {
    return this.withTransaction(async (client) => {
      // 1. Existing linked Google identity
      const byProvider = await client.query<{ user_id: string }>(
        `SELECT user_id
         FROM auth_identities
         WHERE provider = 'google' AND provider_id = $1
         LIMIT 1`,
        [input.providerId],
      );
      if (byProvider.rows[0]) {
        const existing = await this.queryUserById(client, byProvider.rows[0].user_id);
        if (existing) {
          return existing.user;
        }
      }

      // 2. Existing user with matching verified email -> link Google provider
      const byEmail = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1 FOR UPDATE`,
        [input.email],
      );
      if (byEmail.rows[0]) {
        const userId = byEmail.rows[0].id;
        await client.query(
          `INSERT INTO auth_identities (user_id, provider, provider_id)
           VALUES ($1, 'google', $2)
           ON CONFLICT (provider, provider_id) DO NOTHING`,
          [userId, input.providerId],
        );
        const linked = await this.queryUserById(client, userId);
        if (!linked) {
          throw new Error('Linked user could not be loaded');
        }
        return linked.user;
      }

      // 3. First-time Google sign-in -> create user with collision-safe generated username
      let createdUserId: string | null = null;
      for (const candidate of input.usernameCandidates) {
        await client.query('SAVEPOINT sp_google_user');
        try {
          const inserted = await client.query<{ id: string }>(
            `INSERT INTO users (email, username, display_name, password_hash)
             VALUES ($1, $2, $3, NULL)
             RETURNING id`,
            [input.email, candidate, input.displayName],
          );
          await client.query('RELEASE SAVEPOINT sp_google_user');
          createdUserId = inserted.rows[0]!.id;
          break;
        } catch (err) {
          await client.query('ROLLBACK TO SAVEPOINT sp_google_user');
          await client.query('RELEASE SAVEPOINT sp_google_user');
          const pgErr = asPgError(err);
          if (pgErr.code === '23505' && pgErr.constraint === 'users_username_uniq') {
            continue;
          }
          if (pgErr.code === '23505' && pgErr.constraint === 'users_email_uniq') {
            // Concurrent sign-in raced on email creation; link to that user
            const raced = await client.query<{ id: string }>(
              `SELECT id FROM users WHERE email = $1 LIMIT 1`,
              [input.email],
            );
            if (raced.rows[0]) {
              createdUserId = raced.rows[0].id;
              break;
            }
          }
          throw err;
        }
      }

      if (!createdUserId) {
        throw new Error('Failed to allocate unique username for Google user');
      }

      await client.query(
        `INSERT INTO auth_identities (user_id, provider, provider_id)
         VALUES ($1, 'google', $2)
         ON CONFLICT (provider, provider_id) DO NOTHING`,
        [createdUserId, input.providerId],
      );

      const created = await this.queryUserById(client, createdUserId);
      if (!created) {
        throw new Error('Created Google user could not be loaded');
      }
      return created.user;
    });
  }

  async createRefreshToken(input: {
    userId: string;
    tokenHash: string;
    familyId: string;
    expiresAt: Date;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [input.userId, input.tokenHash, input.familyId, input.expiresAt],
    );
  }

  async rotateRefreshToken(input: {
    tokenHash: string;
    newTokenHash: string;
    newExpiresAt: Date;
  }): Promise<RotateRefreshTokenResult> {
    return this.withTransaction(async (client) => {
      const res = await client.query<{
        id: string;
        user_id: string;
        family_id: string;
        replaced_by: string | null;
        revoked_at: Date | null;
        expires_at: Date;
      }>(
        `SELECT id, user_id, family_id, replaced_by, revoked_at, expires_at
         FROM refresh_tokens
         WHERE token_hash = $1
         FOR UPDATE`,
        [input.tokenHash],
      );

      const token = res.rows[0];
      if (!token) {
        return { status: 'invalid' };
      }

      // Reuse detection (§2.4): rotated token presented again -> revoke entire family
      if (token.replaced_by !== null) {
        await client.query(
          `UPDATE refresh_tokens
           SET revoked_at = now()
           WHERE family_id = $1 AND revoked_at IS NULL`,
          [token.family_id],
        );
        return { status: 'reuse_detected' };
      }

      if (token.revoked_at !== null || token.expires_at.getTime() <= Date.now()) {
        return { status: 'invalid' };
      }

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO refresh_tokens (user_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [token.user_id, input.newTokenHash, token.family_id, input.newExpiresAt],
      );

      await client.query(
        `UPDATE refresh_tokens
         SET replaced_by = $1, revoked_at = now()
         WHERE id = $2`,
        [inserted.rows[0]!.id, token.id],
      );

      return { status: 'rotated', userId: token.user_id };
    });
  }

  async revokeRefreshTokenFamilyByHash(tokenHash: string): Promise<void> {
    await this.pool.query(
      `UPDATE refresh_tokens
       SET revoked_at = now()
       WHERE family_id = (
         SELECT family_id FROM refresh_tokens WHERE token_hash = $1 LIMIT 1
       )
       AND revoked_at IS NULL`,
      [tokenHash],
    );
  }

  private async collectKeysForUploads(
    client: PoolClient,
    uploads: Array<{ id: string; s3_raw_key: string; purpose: string }>,
  ): Promise<string[]> {
    if (uploads.length === 0) return [];
    const keys = new Set<string>();
    const uploadIds = uploads.map(u => u.id);

    for (const upload of uploads) {
      keys.add(upload.s3_raw_key);
      if (upload.purpose === 'profile_image') {
        keys.add(`avatars/${upload.id}/thumb.webp`);
        keys.add(`avatars/${upload.id}/medium.webp`);
      }
    }

    const variantsRes = await client.query<{ s3_key: string }>(
      `SELECT s3_key FROM media_upload_variants WHERE upload_id = ANY($1::uuid[])`,
      [uploadIds],
    );
    for (const row of variantsRes.rows) {
      keys.add(row.s3_key);
    }

    return [...keys];
  }

  async updateProfile(userId: string, input: UpdateProfileInput): Promise<UpdateProfileResult | null> {
    return this.withTransaction(async (client) => {
      const currentRes = await client.query<{ id: string; avatar_upload_id: string | null }>(
        `SELECT id, avatar_upload_id FROM users WHERE id = $1 FOR UPDATE`,
        [userId],
      );
      const current = currentRes.rows[0];
      if (!current) {
        return null;
      }

      if (input.avatarUploadId !== undefined && input.avatarUploadId !== null) {
        const uploadRes = await client.query<{ id: string }>(
          `SELECT id
           FROM media_uploads
           WHERE id = $1
             AND user_id = $2
             AND purpose = 'profile_image'
             AND status IN ('processing', 'ready')`,
          [input.avatarUploadId, userId],
        );
        if (!uploadRes.rows[0]) {
          throw new AppError(
            'invalid_upload',
            422,
            'Avatar upload does not exist, is not owned by you, has wrong purpose, or is not processing/ready',
          );
        }
      }

      const setClauses: string[] = [];
      const values: unknown[] = [userId];

      if (input.displayName !== undefined) {
        values.push(input.displayName);
        setClauses.push(`display_name = $${values.length}`);
      }
      if (input.username !== undefined) {
        values.push(input.username);
        setClauses.push(`username = $${values.length}`);
      }
      if (input.avatarUploadId !== undefined) {
        values.push(input.avatarUploadId);
        setClauses.push(`avatar_upload_id = $${values.length}`);
      }

      if (setClauses.length > 0) {
        setClauses.push('updated_at = now()');
        try {
          await client.query(
            `UPDATE users SET ${setClauses.join(', ')} WHERE id = $1`,
            values,
          );
        } catch (err) {
          const pgErr = asPgError(err);
          if (pgErr.code === '23505' && pgErr.constraint === 'users_username_uniq') {
            throw new AppError('username_taken', 409, 'Username is already taken');
          }
          throw err;
        }
      }

      // Clean up the replaced avatar and any other unattached profile_image uploads for this user
      let keysToDelete: string[] = [];
      if (input.avatarUploadId !== undefined) {
        const staleRes = await client.query<{ id: string; s3_raw_key: string; purpose: string }>(
          `SELECT mu.id, mu.s3_raw_key, mu.purpose
           FROM media_uploads mu
           WHERE mu.user_id = $1
             AND mu.purpose = 'profile_image'
             AND ($2::uuid IS NULL OR mu.id <> $2::uuid)
             AND NOT EXISTS (SELECT 1 FROM review_photos rp WHERE rp.upload_id = mu.id)`,
          [userId, input.avatarUploadId],
        );
        if (staleRes.rows.length > 0) {
          keysToDelete = await this.collectKeysForUploads(client, staleRes.rows);
          await client.query(
            `DELETE FROM media_uploads WHERE id = ANY($1::uuid[])`,
            [staleRes.rows.map(r => r.id)],
          );
        }
      }

      const updated = await this.queryUserById(client, userId);
      if (!updated) {
        return null;
      }

      return {
        user: updated.user,
        keysToDelete,
      };
    });
  }

  async updatePasswordAndRevokeOtherTokens(
    userId: string,
    newPasswordHash: string,
    keepTokenHash: string | null,
  ): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query(
        `UPDATE users
         SET password_hash = $2, updated_at = now()
         WHERE id = $1`,
        [userId, newPasswordHash],
      );

      await client.query(
        `UPDATE refresh_tokens
         SET revoked_at = now()
         WHERE user_id = $1
           AND revoked_at IS NULL
           AND ($2::text IS NULL OR token_hash <> $2)`,
        [userId, keepTokenHash],
      );
    });
  }

  async deleteUserAccount(userId: string): Promise<DeleteAccountResult | null> {
    return this.withTransaction(async (client) => {
      const userRes = await client.query<{ id: string }>(
        `SELECT id FROM users WHERE id = $1 FOR UPDATE`,
        [userId],
      );
      if (!userRes.rows[0]) {
        return null;
      }

      // Collect all S3 object keys owned by this user before deleting rows
      const uploadsRes = await client.query<{ id: string; s3_raw_key: string; purpose: string }>(
        `SELECT id, s3_raw_key, purpose FROM media_uploads WHERE user_id = $1`,
        [userId],
      );
      const keys = await this.collectKeysForUploads(client, uploadsRes.rows);

      // Collect places reviewed by this user so aggregates can be recomputed atomically
      const placesRes = await client.query<{ place_id: string }>(
        `SELECT DISTINCT place_id FROM reviews WHERE user_id = $1`,
        [userId],
      );
      const affectedPlaceIds = placesRes.rows.map(r => r.place_id);

      // Delete in FK-safe order (live_trips.itinerary_id and review_photos.upload_id lack ON DELETE CASCADE)
      await client.query(
        `DELETE FROM review_photos
         WHERE review_id IN (SELECT id FROM reviews WHERE user_id = $1)`,
        [userId],
      );
      await client.query(
        `DELETE FROM reports
         WHERE reporter_id = $1
            OR review_id IN (SELECT id FROM reviews WHERE user_id = $1)`,
        [userId],
      );
      await client.query(`DELETE FROM reviews WHERE user_id = $1`, [userId]);

      if (affectedPlaceIds.length > 0) {
        await client.query(
          `UPDATE places p
           SET
             tb_review_count = agg.cnt,
             tb_rating_avg = agg.avg_rating,
             updated_at = now()
           FROM (
             SELECT
               affected.place_id,
               COUNT(r.id)::int AS cnt,
               AVG(r.rating)::numeric AS avg_rating
             FROM unnest($1::uuid[]) AS affected(place_id)
             LEFT JOIN reviews r ON r.place_id = affected.place_id
             GROUP BY affected.place_id
           ) agg
           WHERE p.id = agg.place_id`,
          [affectedPlaceIds],
        );
      }

      await client.query(`UPDATE live_trips SET current_stop_id = NULL WHERE user_id = $1`, [userId]);
      await client.query(`DELETE FROM live_trips WHERE user_id = $1`, [userId]);
      await client.query(`DELETE FROM itineraries WHERE user_id = $1`, [userId]);
      await client.query(`UPDATE users SET avatar_upload_id = NULL WHERE id = $1`, [userId]);
      await client.query(`DELETE FROM media_uploads WHERE user_id = $1`, [userId]);
      await client.query(`DELETE FROM users WHERE id = $1`, [userId]);

      return { keysToDelete: [...keys] };
    });
  }
}
