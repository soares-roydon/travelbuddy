import { describe, expect, it } from 'vitest';
import { verifyServiceToken } from '../../src/modules/internal/service.js';

describe('Internal service token verification (API §7)', () => {
  it('accepts matching Bearer tokens', () => {
    expect(verifyServiceToken('Bearer secret-token-123', 'secret-token-123')).toBe(true);
    expect(verifyServiceToken('bearer secret-token-123', 'secret-token-123')).toBe(true);
  });

  it('rejects missing, malformed, or mismatched tokens', () => {
    expect(verifyServiceToken(undefined, 'secret-token-123')).toBe(false);
    expect(verifyServiceToken('Basic secret-token-123', 'secret-token-123')).toBe(false);
    expect(verifyServiceToken('Bearer ', 'secret-token-123')).toBe(false);
    expect(verifyServiceToken('Bearer wrong', 'secret-token-123')).toBe(false);
    expect(verifyServiceToken('Bearer secret-token-123', undefined)).toBe(false);
    expect(verifyServiceToken('Bearer secret-token-123', '')).toBe(false);
  });
});
