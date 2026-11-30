import * as crypto from 'node:crypto';

const ARGON2_MEMORY_KIB = 65536;
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;
const ARGON2_SALT_LENGTH = 16;

const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELISM = 1;
const SCRYPT_KEY_LENGTH = 32;

// Fixed valid PHC hash used when an account is missing or has no password,
// keeping login failure latency comparable to a real password check (FR-002).
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const DUMMY_SCRYPT_HASH =
  '$scrypt$N=16384,r=8,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

interface Argon2Parameters {
  message: string | Buffer;
  nonce: string | Buffer;
  parallelism: number;
  tagLength: number;
  memory: number;
  passes: number;
}

type Argon2Fn = (
  algorithm: 'argon2d' | 'argon2i' | 'argon2id',
  parameters: Argon2Parameters,
  callback: (err: Error | null, derivedKey: Buffer) => void,
) => void;

function getNativeArgon2(): Argon2Fn | null {
  const fn = (crypto as unknown as { argon2?: Argon2Fn }).argon2;
  return typeof fn === 'function' ? fn : null;
}

function runArgon2id(
  password: string,
  nonce: Buffer,
  memory: number,
  passes: number,
  parallelism: number,
  tagLength: number,
): Promise<Buffer> {
  const argon2 = getNativeArgon2();
  if (!argon2) {
    return Promise.reject(new Error('crypto.argon2 is not available in this Node.js runtime'));
  }
  return new Promise((resolve, reject) => {
    argon2(
      'argon2id',
      {
        message: password,
        nonce,
        memory,
        passes,
        parallelism,
        tagLength,
      },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

function runScrypt(
  password: string,
  salt: Buffer,
  cost: number,
  blockSize: number,
  parallelism: number,
  keyLength: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      keyLength,
      { N: cost, r: blockSize, p: parallelism, maxmem: 64 * 1024 * 1024 },
      (err, derivedKey) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(derivedKey);
      },
    );
  });
}

function toUnpaddedBase64(buf: Buffer): string {
  return buf.toString('base64').replace(/=+$/, '');
}

/**
 * Hash a plaintext password using Argon2id (or scrypt if running on Node < 24.7)
 * and return a PHC-formatted string (NFR-005).
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(ARGON2_SALT_LENGTH);
  if (getNativeArgon2()) {
    const derived = await runArgon2id(
      password,
      salt,
      ARGON2_MEMORY_KIB,
      ARGON2_PASSES,
      ARGON2_PARALLELISM,
      ARGON2_TAG_LENGTH,
    );
    return `$argon2id$v=19$m=${ARGON2_MEMORY_KIB},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${toUnpaddedBase64(salt)}$${toUnpaddedBase64(derived)}`;
  }

  const derived = await runScrypt(
    password,
    salt,
    SCRYPT_COST,
    SCRYPT_BLOCK_SIZE,
    SCRYPT_PARALLELISM,
    SCRYPT_KEY_LENGTH,
  );
  return `$scrypt$N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELISM}$${toUnpaddedBase64(salt)}$${toUnpaddedBase64(derived)}`;
}

function parseParamMap(rawParams: string): Map<string, number> | null {
  const paramEntries = new Map<string, number>();
  for (const segment of rawParams.split(',')) {
    const eq = segment.indexOf('=');
    if (eq <= 0) return null;
    const key = segment.slice(0, eq);
    const value = Number(segment.slice(eq + 1));
    if (!Number.isInteger(value) || value <= 0) return null;
    paramEntries.set(key, value);
  }
  return paramEntries;
}

/**
 * Verify a plaintext password against a PHC-formatted Argon2id or scrypt hash.
 */
export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  const parts = encodedHash.split('$');
  if (parts.length === 5 && parts[1] === 'scrypt') {
    const paramEntries = parseParamMap(parts[2]!);
    if (!paramEntries) return false;
    const cost = paramEntries.get('N');
    const blockSize = paramEntries.get('r');
    const parallelism = paramEntries.get('p');
    if (!cost || !blockSize || !parallelism) return false;
    const salt = Buffer.from(parts[3]!, 'base64');
    const expectedTag = Buffer.from(parts[4]!, 'base64');
    if (salt.length < 8 || expectedTag.length < 16) return false;
    const derived = await runScrypt(password, salt, cost, blockSize, parallelism, expectedTag.length);
    return derived.length === expectedTag.length && crypto.timingSafeEqual(derived, expectedTag);
  }

  // Expected: ['', 'argon2id', 'v=19', 'm=...,t=...,p=...', '<salt>', '<hash>']
  if (parts.length !== 6 || parts[1] !== 'argon2id' || parts[2] !== 'v=19') {
    return false;
  }

  const paramEntries = parseParamMap(parts[3]!);
  if (!paramEntries) {
    return false;
  }

  const memory = paramEntries.get('m');
  const passes = paramEntries.get('t');
  const parallelism = paramEntries.get('p');
  if (!memory || !passes || !parallelism) {
    return false;
  }

  const salt = Buffer.from(parts[4]!, 'base64');
  const expectedTag = Buffer.from(parts[5]!, 'base64');
  if (salt.length < 8 || expectedTag.length < 16) {
    return false;
  }

  const derived = await runArgon2id(
    password,
    salt,
    memory,
    passes,
    parallelism,
    expectedTag.length,
  );

  if (derived.length !== expectedTag.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expectedTag);
}

/**
 * Perform a dummy password verification to mitigate user-enumeration timing leaks.
 */
export async function verifyDummyPassword(password: string): Promise<void> {
  await verifyPassword(password, getNativeArgon2() ? DUMMY_PASSWORD_HASH : DUMMY_SCRYPT_HASH);
}
