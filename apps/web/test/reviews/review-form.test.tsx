import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import { clearAuthSession } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

const mockPush = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/places/place-1/review',
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { ReviewFormView } from '@/features/reviews/ReviewFormView';

const MOCK_USER = {
  id: 'user-me',
  email: 'roydon@example.com',
  username: 'roydon',
  displayName: 'Roydon',
  avatarUrl: null,
  providers: ['password'] as ('password' | 'google')[],
  createdAt: '2026-11-26T00:00:00Z',
};

const PLACE_DETAIL = {
  id: 'place-1',
  name: 'Fort Aguada',
  location: { lat: 15.492, lng: 73.773 },
  locality: 'Candolim',
  categories: [],
  rating: { travelbuddy: { average: 4.6, count: 82 }, external: null },
  thumbnailUrl: null,
  description: null,
  address: null,
  openingHours: null,
  interests: [],
  photos: [],
};

const EXISTING_PHOTO = {
  id: 'old-photo-1',
  source: 'community' as const,
  urls: {
    thumb: 'https://cdn.example/old-thumb.webp',
    medium: 'https://cdn.example/old-med.webp',
    large: 'https://cdn.example/old-large.webp',
  },
  width: 800,
  height: 600,
  credit: null,
  reviewId: 'rev-mine',
};

function renderReviewForm(props?: { initialReviewId?: string }) {
  return render(
    <>
      <SvgDefs />
      <ToastProvider>
        <AuthProvider>
          <ReviewFormView placeId="place-1" initialReviewId={props?.initialReviewId} />
        </AuthProvider>
      </ToastProvider>
    </>,
  );
}

describe('ReviewFormView (/places/[placeId]/review) (FR-084..091, NFR-008, AC-016, AC-017)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAuthSession();
    mockPush.mockReset();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('prompts sign-in when unauthenticated', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') return new Response(null, { status: 401 });
      if (url === '/v1/places/place-1') {
        return new Response(JSON.stringify(PLACE_DETAIL), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderReviewForm();

    await waitFor(() => {
      expect(
        screen.getByText('Sign in to rate places and share photos with TravelBuddy travellers.'),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login?next=%2Fplaces%2Fplace-1%2Freview',
    );
  });

  it('creates a review with rating, 2000-char text, presigned photo upload + polling, and Idempotency-Key', async () => {
    const user = userEvent.setup({ applyAccept: false });
    let createdPayload: Record<string, unknown> | null = null;
    let idempotencyHeader: string | null = null;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-1', expiresInS: 900 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me') {
        return new Response(JSON.stringify(MOCK_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/places/place-1') {
        return new Response(JSON.stringify(PLACE_DETAIL), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/place-1/reviews') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ items: [], nextCursor: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/media/uploads' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            upload: {
              id: 'up-rev-1',
              purpose: 'review_photo',
              status: 'pending_upload',
              rejectionReason: null,
              photo: null,
              avatarUrls: null,
            },
            put: {
              url: 'https://s3.example.test/uploads/raw/up-rev-1',
              headers: { 'Content-Type': 'image/jpeg' },
              expiresAt: '2026-11-26T12:00:00Z',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://s3.example.test/')) {
        expect(new Headers(init?.headers).get('Authorization')).toBeNull();
        return new Response(null, { status: 200 });
      }
      if (url === '/v1/media/uploads/up-rev-1/complete') {
        return new Response(
          JSON.stringify({
            id: 'up-rev-1',
            purpose: 'review_photo',
            status: 'ready',
            rejectionReason: null,
            photo: {
              id: 'up-rev-1',
              source: 'community',
              urls: {
                thumb: 'https://cdn.example/up-thumb.webp',
                medium: 'https://cdn.example/up-med.webp',
                large: 'https://cdn.example/up-large.webp',
              },
              width: 800,
              height: 600,
              credit: null,
              reviewId: null,
            },
            avatarUrls: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/places/place-1/reviews' && init?.method === 'POST') {
        idempotencyHeader = new Headers(init.headers).get('Idempotency-Key');
        createdPayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'rev-new',
            placeId: 'place-1',
            author: {
              id: 'user-me',
              username: 'roydon',
              displayName: 'Roydon',
              avatarUrl: null,
            },
            rating: 4,
            body: 'Great sunset spot.',
            photos: [],
            createdAt: '2026-11-26T11:00:00Z',
            updatedAt: '2026-11-26T11:00:00Z',
            isMine: true,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderReviewForm();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Review Fort Aguada' })).toBeInTheDocument();
    });

    // Contract limit is 2000 chars (SPEC §3.3.4)
    expect(screen.getByText('0 / 2000')).toBeInTheDocument();
    expect(
      screen.getByText(/Location details are removed from your photos\./),
    ).toBeInTheDocument();

    // Rejects invalid image file type client-side (e.g. when OS dialog passes a non-accepted MIME)
    const fileInput = screen.getByLabelText('Add review photos') as HTMLInputElement;
    const badFile = new File(['bad'], 'anim.gif', { type: 'image/gif' });
    await user.upload(fileInput, badFile);
    await waitFor(() => {
      expect(screen.getByText('Please choose a JPEG, PNG, or WebP image.')).toBeInTheDocument();
    });

    // Upload valid JPEG photo
    const goodFile = new File([new Uint8Array(1024)], 'fort.jpg', { type: 'image/jpeg' });
    await user.upload(fileInput, goodFile);
    await waitFor(() => {
      expect(screen.getByText('1 of 5')).toBeInTheDocument();
    });

    // Select 4 stars -> Great
    await user.click(screen.getByRole('radio', { name: '4 stars' }));
    expect(screen.getByText('Great')).toBeInTheDocument();

    // Type review text
    await user.type(screen.getByLabelText(/Your review/), 'Great sunset spot.');

    // Submit review
    await user.click(screen.getByRole('button', { name: 'Post review' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/places/place-1');
    });
    expect(idempotencyHeader).toBeTruthy();
    expect(createdPayload).toEqual({
      rating: 4,
      body: 'Great sunset spot.',
      photoUploadIds: ['up-rev-1'],
    });
  });

  it('pre-fills and updates an existing review via PATCH /v1/reviews/{id} including removePhotoIds (FR-090)', async () => {
    const user = userEvent.setup();
    let patchPayload: Record<string, unknown> | null = null;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-1', expiresInS: 900 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me') {
        return new Response(JSON.stringify(MOCK_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/places/place-1') {
        return new Response(JSON.stringify(PLACE_DETAIL), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/v1/places/place-1/reviews')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'rev-mine',
                placeId: 'place-1',
                author: {
                  id: 'user-me',
                  username: 'roydon',
                  displayName: 'Roydon',
                  avatarUrl: null,
                },
                rating: 4,
                body: 'Original review text',
                photos: [EXISTING_PHOTO],
                createdAt: '2026-11-23T10:00:00Z',
                updatedAt: '2026-11-23T10:00:00Z',
                isMine: true,
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/reviews/rev-mine' && init?.method === 'PATCH') {
        patchPayload = JSON.parse(String(init.body)) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            id: 'rev-mine',
            placeId: 'place-1',
            author: {
              id: 'user-me',
              username: 'roydon',
              displayName: 'Roydon',
              avatarUrl: null,
            },
            rating: 5,
            body: 'Updated review text',
            photos: [],
            createdAt: '2026-11-23T10:00:00Z',
            updatedAt: '2026-11-26T11:30:00Z',
            isMine: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderReviewForm({ initialReviewId: 'rev-mine' });

    await waitFor(() => {
      expect(screen.getByDisplayValue('Original review text')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();

    // Remove existing photo & update rating + body
    await user.click(screen.getByRole('button', { name: 'Remove existing photo' }));
    await user.click(screen.getByRole('radio', { name: '5 stars' }));
    const textarea = screen.getByLabelText(/Your review/);
    await user.clear(textarea);
    await user.type(textarea, 'Updated review text');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/places/place-1');
    });
    expect(patchPayload).toEqual({
      rating: 5,
      body: 'Updated review text',
      removePhotoIds: ['old-photo-1'],
    });
  });
});
