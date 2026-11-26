import { isApiError } from '@/lib/api';
import { MediaUploadError } from '@/lib/media';

export type ErrorContext = 'login' | 'register' | 'google' | 'profile' | 'password' | 'delete';

export interface NormalizedUiError {
  message: string;
  fieldErrors: Record<string, string>;
  code?: string;
}

const REJECTION_REASON_MESSAGES: Record<string, string> = {
  unsupported_type: 'File type is not supported. Choose a JPEG, PNG, or WebP image.',
  too_large: 'Image exceeds the 5 MB profile photo limit.',
  corrupt: 'This image appears damaged or unreadable. Please try another file.',
  unsafe: 'This image failed our safety check and could not be used.',
};

function normalizeFieldPath(path: string): string {
  return path
    .replace(/^\/+/, '')
    .replace(/^body\//, '')
    .split('/')[0] ?? '';
}

export function formatMediaError(err: unknown): string {
  if (err instanceof MediaUploadError) {
    if (err.code === 'processing_rejected' && err.rejectionReason) {
      return REJECTION_REASON_MESSAGES[err.rejectionReason] ?? err.message;
    }
    return err.message;
  }
  if (isApiError(err)) {
    if (err.code === 'payload_too_large') {
      return REJECTION_REASON_MESSAGES.too_large;
    }
    if (err.code === 'unsupported_media_type') {
      return REJECTION_REASON_MESSAGES.unsupported_type;
    }
    if (err.code === 'rate_limited') {
      return 'Too many upload requests. Please wait a little while before trying again.';
    }
    return err.detail || 'Could not upload profile photo.';
  }
  return 'Could not upload profile photo. Please try again.';
}

export function normalizeApiError(
  err: unknown,
  context: ErrorContext,
  options?: { username?: string },
): NormalizedUiError {
  if (!isApiError(err)) {
    return {
      message: 'Something went wrong. Please try again.',
      fieldErrors: {},
    };
  }

  const fieldErrors: Record<string, string> = {};
  if (err.code === 'validation_failed' && err.errors?.length) {
    for (const item of err.errors) {
      const key = normalizeFieldPath(item.path);
      if (key && !fieldErrors[key]) {
        fieldErrors[key] = item.message;
      }
    }
  }

  switch (err.code) {
    case 'invalid_credentials':
      if (context === 'password') {
        return {
          code: err.code,
          message: 'Current password is incorrect.',
          fieldErrors: { currentPassword: 'Current password is incorrect.' },
        };
      }
      if (context === 'delete') {
        return {
          code: err.code,
          message: 'Password is incorrect.',
          fieldErrors: { password: 'Password is incorrect.' },
        };
      }
      return {
        code: err.code,
        message: 'Incorrect email or password. Please try again.',
        fieldErrors: {},
      };

    case 'invalid_google_token':
      return {
        code: err.code,
        message: 'Google sign-in could not be verified. Please try again.',
        fieldErrors: {},
      };

    case 'email_taken':
      return {
        code: err.code,
        message: 'An account with this email already exists. Try signing in instead.',
        fieldErrors: { email: 'This email is already registered.' },
      };

    case 'username_taken': {
      const handle = options?.username ? `@${options.username}` : 'This username';
      return {
        code: err.code,
        message: `${handle} is already taken. Try one of these.`,
        fieldErrors: { username: `${handle} is already taken. Try one of these.` },
      };
    }

    case 'no_password_set':
      return {
        code: err.code,
        message: 'This account uses Google sign-in and does not have a password set.',
        fieldErrors: {},
      };

    case 'invalid_upload':
      return {
        code: err.code,
        message: 'That profile photo is not ready or no longer valid. Please upload it again.',
        fieldErrors: {},
      };

    case 'payload_too_large':
      return {
        code: err.code,
        message: REJECTION_REASON_MESSAGES.too_large,
        fieldErrors: {},
      };

    case 'unsupported_media_type':
      return {
        code: err.code,
        message: REJECTION_REASON_MESSAGES.unsupported_type,
        fieldErrors: {},
      };

    case 'validation_failed': {
      const firstFieldMsg = Object.values(fieldErrors)[0];
      return {
        code: err.code,
        message: firstFieldMsg ?? (err.detail || 'Please check the highlighted fields.'),
        fieldErrors,
      };
    }

    case 'rate_limited':
      return {
        code: err.code,
        message: 'Too many attempts. Please wait a minute and try again.',
        fieldErrors: {},
      };

    case 'token_reuse_detected':
    case 'invalid_refresh_token':
    case 'token_expired':
    case 'unauthorized':
      return {
        code: err.code,
        message: 'Your session expired. Please sign in again.',
        fieldErrors: {},
      };

    case 'network_error':
      return {
        code: err.code,
        message: 'Unable to reach TravelBuddy. Please check your connection.',
        fieldErrors: {},
      };

    case 'internal_error':
    case 'service_unavailable':
      return {
        code: err.code,
        message: 'TravelBuddy is temporarily unavailable. Please try again shortly.',
        fieldErrors: {},
      };

    default:
      return {
        code: err.code,
        message: err.detail || 'Request failed. Please try again.',
        fieldErrors,
      };
  }
}
