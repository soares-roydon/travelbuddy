import { afterEach, describe, expect, it, vi } from 'vitest';
import { setAccessToken } from '@/lib/api';
import { MediaUploadError, uploadMedia, validateMediaFile } from '@/lib/media';

describe('src/lib/media.ts (§4.8, FR-087, FR-105, NFR-008)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setAccessToken(null);
    vi.restoreAllMocks();
  });

  it('rejects unsupported MIME types and oversized files before hitting API', () => {
    const gif = new File(['abc'], 'anim.gif', { type: 'image/gif' });
    expect(() => validateMediaFile(gif, 'review_photo')).toThrowError(MediaUploadError);

    const bigProfile = new File([new Uint8Array(5_242_881)], 'big.jpg', {
      type: 'image/jpeg',
    });
    expect(() => validateMediaFile(bigProfile, 'profile_image')).toThrowError(MediaUploadError);
  });

  it('executes presigned upload -> complete -> status polling until ready', async () => {
    setAccessToken('user-jwt');
    const stages: string[] = [];
    let pollCount = 0;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url === '/v1/media/uploads' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            upload: {
              id: 'up-1',
              purpose: 'review_photo',
              status: 'pending_upload',
              rejectionReason: null,
              photo: null,
              avatarUrls: null,
            },
            put: {
              url: 'https://s3.example.test/uploads/raw/up-1?sig=123',
              headers: { 'Content-Type': 'image/webp' },
              expiresAt: '2026-11-26T12:00:00Z',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.startsWith('https://s3.example.test/')) {
        // S3 presigned PUT must not carry API credentials or Authorization header
        expect(init?.credentials).toBeUndefined();
        expect(new Headers(init?.headers).get('Authorization')).toBeNull();
        return new Response(null, { status: 200 });
      }

      if (url === '/v1/media/uploads/up-1/complete') {
        return new Response(
          JSON.stringify({
            id: 'up-1',
            purpose: 'review_photo',
            status: 'processing',
            rejectionReason: null,
            photo: null,
            avatarUrls: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === '/v1/media/uploads/up-1') {
        pollCount += 1;
        return new Response(
          JSON.stringify({
            id: 'up-1',
            purpose: 'review_photo',
            status: pollCount >= 2 ? 'ready' : 'processing',
            rejectionReason: null,
            photo:
              pollCount >= 2
                ? {
                    id: 'up-1',
                    source: 'community',
                    urls: {
                      thumb: 'https://cdn.example/photos/up-1/thumb.webp',
                      medium: 'https://cdn.example/photos/up-1/medium.webp',
                      large: 'https://cdn.example/photos/up-1/large.webp',
                    },
                    width: 800,
                    height: 600,
                    credit: null,
                    reviewId: null,
                  }
                : null,
            avatarUrls: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const file = new File([new Uint8Array(1024)], 'fort.webp', { type: 'image/webp' });
    const result = await uploadMedia(file, {
      purpose: 'review_photo',
      pollIntervalMs: 1,
      onStage: (s) => stages.push(s),
    });

    expect(result.status).toBe('ready');
    expect(result.photo?.urls.medium).toContain('up-1/medium.webp');
    expect(stages).toEqual([
      'validating',
      'requesting_ticket',
      'uploading',
      'completing',
      'processing',
      'ready',
    ]);
  });

  it('throws MediaUploadError with rejectionReason when worker rejects image', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/media/uploads') {
        return new Response(
          JSON.stringify({
            upload: {
              id: 'up-2',
              purpose: 'profile_image',
              status: 'pending_upload',
              rejectionReason: null,
              photo: null,
              avatarUrls: null,
            },
            put: {
              url: 'https://s3.example.test/uploads/raw/up-2',
              headers: {},
              expiresAt: '2026-11-26T12:00:00Z',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://s3.example.test/')) {
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/complete')) {
        return new Response(
          JSON.stringify({
            id: 'up-2',
            purpose: 'profile_image',
            status: 'processing',
            rejectionReason: null,
            photo: null,
            avatarUrls: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          id: 'up-2',
          purpose: 'profile_image',
          status: 'rejected',
          rejectionReason: 'unsafe',
          photo: null,
          avatarUrls: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const file = new File([new Uint8Array(512)], 'avatar.png', { type: 'image/png' });
    await expect(
      uploadMedia(file, { purpose: 'profile_image', pollIntervalMs: 1 }),
    ).rejects.toMatchObject({
      code: 'processing_rejected',
      rejectionReason: 'unsafe',
    });
  });
});
