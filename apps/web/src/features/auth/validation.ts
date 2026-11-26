export const USERNAME_REGEX = /^[a-z0-9_]{3,30}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 50;
export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 30;

export function normalizeUsernameInput(raw: string): string {
  return raw.toLowerCase().replace(/\s+/g, '');
}

export function validateUsernameFormat(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) {
    return 'Username is required.';
  }
  if (value.length < USERNAME_MIN_LENGTH) {
    return `Username must be at least ${USERNAME_MIN_LENGTH} characters.`;
  }
  if (value.length > USERNAME_MAX_LENGTH) {
    return `Username must be at most ${USERNAME_MAX_LENGTH} characters.`;
  }
  if (!USERNAME_REGEX.test(value)) {
    return 'Use lowercase letters, numbers, and underscores only.';
  }
  return null;
}

export function validateDisplayName(raw: string): string | null {
  const value = raw.trim();
  if (value.length < DISPLAY_NAME_MIN_LENGTH) {
    return 'Display name is required.';
  }
  if (value.length > DISPLAY_NAME_MAX_LENGTH) {
    return `Display name must be at most ${DISPLAY_NAME_MAX_LENGTH} characters.`;
  }
  return null;
}

export function validateEmail(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (!value) {
    return 'Email is required.';
  }
  if (value.length > 254 || !EMAIL_REGEX.test(value)) {
    return 'Enter a valid email address.';
  }
  return null;
}

export function validatePassword(value: string, fieldLabel = 'Password'): string | null {
  if (!value) {
    return `${fieldLabel} is required.`;
  }
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `${fieldLabel} must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (value.length > PASSWORD_MAX_LENGTH) {
    return `${fieldLabel} must be at most ${PASSWORD_MAX_LENGTH} characters.`;
  }
  return null;
}

/**
 * Generates up to 3 valid lowercase username alternatives (3..30 chars, ^[a-z0-9_]+$)
 * when the API rejects a submit with 409 username_taken.
 */
export function generateUsernameSuggestions(rejectedUsername: string, displayName = ''): string[] {
  const cleanRejected = rejectedUsername
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .replace(/^_+|_+$/g, '');
  const base = cleanRejected.length >= 2 ? cleanRejected : 'goa_traveler';

  const cleanDisplay = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const candidates = [
    `${base.slice(0, 27)}_28`,
    base.replace(/_/g, '').slice(0, 30),
    cleanDisplay && cleanDisplay !== base
      ? `${cleanDisplay.slice(0, 26)}_goa`
      : `${base.slice(0, 26)}_goa`,
    `${base.slice(0, 25)}_trips`,
  ];

  const unique: string[] = [];
  for (const candidate of candidates) {
    if (
      candidate !== rejectedUsername.toLowerCase() &&
      USERNAME_REGEX.test(candidate) &&
      !unique.includes(candidate)
    ) {
      unique.push(candidate);
    }
    if (unique.length >= 3) break;
  }
  return unique;
}

/**
 * Restricts post-auth redirects to internal app paths (prevents open redirects).
 */
export function getSafeNextPath(nextParam: string | null | undefined, fallback = '/explore'): string {
  if (!nextParam) return fallback;
  const trimmed = nextParam.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}
