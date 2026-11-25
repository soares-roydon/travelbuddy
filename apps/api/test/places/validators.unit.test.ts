import { describe, it, expect } from 'vitest';
import {
  computeEtag,
  decodePlacesCursor,
  encodePlacesCursor,
  escapeLike,
  matchesIfNoneMatch,
  parseBbox,
  parseNear,
} from '../../src/modules/places/validators.js';
import { AppError } from '../../src/shared/app-error.js';

describe('Places validators (unit)', () => {
  describe('parseNear (FR-014, FR-015)', () => {
    it('parses valid lat,lng coordinates including boundary values', () => {
      expect(parseNear('15.4920,73.7736')).toEqual({ lat: 15.492, lng: 73.7736 });
      expect(parseNear(' -90 , 180 ')).toEqual({ lat: -90, lng: 180 });
      expect(parseNear('90,-180')).toEqual({ lat: 90, lng: -180 });
    });

    it('rejects malformed or out-of-range coordinates with 400 validation_failed', () => {
      for (const bad of ['', '15.4', '15.4,73.7,10', 'abc,73.7', '15.4,', '91,73.7', '-91,73.7', '15.4,181', '15.4,-181']) {
        try {
          parseNear(bad);
          expect.fail(`Expected parseNear("${bad}") to throw`);
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).code).toBe('validation_failed');
          expect((err as AppError).statusCode).toBe(400);
        }
      }
    });
  });

  describe('parseBbox (FR-015, FR-058)', () => {
    it('parses valid Goa bounding box', () => {
      expect(parseBbox('73.65,14.85,74.35,15.75')).toEqual({
        west: 73.65,
        south: 14.85,
        east: 74.35,
        north: 15.75,
      });
    });

    it('rejects malformed, inverted, out-of-range, or >10x10 degree bbox with 400 invalid_bbox', () => {
      const invalidCases = [
        '73.65,14.85,74.35',           // wrong part count
        '73.65,14.85,74.35,15.75,1',    // too many parts
        '73.65,14.85,NaN,15.75',        // non-numeric
        '74.35,14.85,73.65,15.75',      // west > east
        '73.65,15.75,74.35,14.85',      // south > north
        '73.65,14.85,73.65,15.75',      // west == east
        '-181,14.85,-179,15.75',        // out of lng range
        '73.65,-91,74.35,-89',          // out of lat range
        '65.0,10.0,76.0,15.0',          // span 11 deg > 10 deg
        '73.0,5.0,75.0,16.0',           // span 11 deg > 10 deg
      ];

      for (const bad of invalidCases) {
        try {
          parseBbox(bad);
          expect.fail(`Expected parseBbox("${bad}") to throw`);
        } catch (err) {
          expect(err).toBeInstanceOf(AppError);
          expect((err as AppError).code).toBe('invalid_bbox');
          expect((err as AppError).statusCode).toBe(400);
        }
      }
    });
  });

  describe('Cursor encoding/decoding', () => {
    const id = '11111111-1111-4111-8111-111111111111';

    it('round-trips near, q, and name cursors', () => {
      const nearCursor = { mode: 'near' as const, d: 1234.56, id };
      expect(decodePlacesCursor(encodePlacesCursor(nearCursor), 'near')).toEqual(nearCursor);

      const qCursor = { mode: 'q' as const, r: 3, n: 'Fort Aguada', id };
      expect(decodePlacesCursor(encodePlacesCursor(qCursor), 'q')).toEqual(qCursor);

      const nameCursor = { mode: 'name' as const, n: 'Baga Beach', id };
      expect(decodePlacesCursor(encodePlacesCursor(nameCursor), 'name')).toEqual(nameCursor);
    });

    it('rejects corrupt or mode-mismatched cursors with 400 validation_failed', () => {
      const nearEncoded = encodePlacesCursor({ mode: 'near', d: 100, id });
      expect(() => decodePlacesCursor(nearEncoded, 'name')).toThrowError(AppError);
      expect(() => decodePlacesCursor('not-valid-base64!!!', 'name')).toThrowError(AppError);

      try {
        decodePlacesCursor(nearEncoded, 'q');
        expect.fail('Expected mode mismatch to throw');
      } catch (err) {
        expect((err as AppError).code).toBe('validation_failed');
        expect((err as AppError).statusCode).toBe(400);
      }
    });
  });

  describe('escapeLike & ETag helpers', () => {
    it('escapes SQL LIKE wildcards', () => {
      expect(escapeLike('100%_test\\path')).toBe('100\\%\\_test\\\\path');
    });

    it('computes deterministic ETags and matches If-None-Match', () => {
      const etag1 = computeEtag({ a: 1, b: 'x' });
      const etag2 = computeEtag({ a: 1, b: 'x' });
      const etag3 = computeEtag({ a: 2, b: 'x' });

      expect(etag1).toBe(etag2);
      expect(etag1).not.toBe(etag3);
      expect(matchesIfNoneMatch(etag1, etag1)).toBe(true);
      expect(matchesIfNoneMatch(`W/${etag1}`, etag1)).toBe(true);
      expect(matchesIfNoneMatch('"other", ' + etag1, etag1)).toBe(true);
      expect(matchesIfNoneMatch('*', etag1)).toBe(true);
      expect(matchesIfNoneMatch('"other"', etag1)).toBe(false);
    });
  });
});
