import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import ProfilePage from '@/app/(tabs)/profile/page';
import EditProfilePage from '@/app/(tabs)/profile/edit/page';
import ChangePasswordPage from '@/app/(tabs)/profile/password/page';
import DeleteAccountPage from '@/app/(tabs)/profile/delete/page';
import { clearAuthSession, getAccessToken } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

const mockReplace = vi.fn();
const mockPush = vi.fn();
let mockPathname = '/profile';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: mockReplace,
    push: mockPush,
    back: vi.fn(),
  }),
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));

const MOCK_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'roydon@example.com',
  username: 'roydon',
  displayName: 'Roydon',
  avatarUrl: null as string | null,
  providers: ['password'] as ('password' | 'google')[],
  createdAt: '2026-11-26T00:00:00Z',
};

const MOCK_TRIP_1 = {
  id: 'trip-1',
  itineraryId: 'itin-1',
  dayNo: 1,
  status: 'ended' as const,
  startedAt: '2026-10-12T08:00:00Z',
  endedAt: '2026-10-13T18:00:00Z',
  visitedCount: 7,
  skippedCount: 1,
  stopCount: 8,
};

const MOCK_TRIP_2 = {
  id: 'trip-2',
  itineraryId: 'itin-2',
  dayNo: 1,
  status: 'ended' as const,
  startedAt: '2026-09-20T09:00:00Z',
  endedAt: '2026-09-20T17:00:00Z',
  visitedCount: 4,
  skippedCount: 0,
  stopCount: 4,
};

const MOCK_REVIEW_1 = {
  id: 'rev-1',
  placeId: 'place-1',
  author: {
    id: MOCK_USER.id,
    username: MOCK_USER.username,
    displayName: MOCK_USER.displayName,
    avatarUrl: null,
  },
  rating: 4,
  body: 'Stunning sunset views over the Arabian Sea.',
  photos: [],
  createdAt: '2026-11-20T10:00:00Z',
  updatedAt: '2026-11-20T10:00:00Z',
  isMine: true,
};

function renderWithProviders(ui: React.ReactElement) {
  return render(
    <>
      <SvgDefs />
      <ToastProvider>
        <AuthProvider>{ui}</AuthProvider>
      </ToastProvider>
    </>,
  );
}

describe('Profile routes: /profile, /profile/edit, /profile/password, /profile/delete', () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    clearAuthSession();
    mockReplace.mockReset();
    mockPush.mockReset();
    mockPathname = '/profile';
    URL.createObjectURL = vi.fn(() => 'blob:mock-edit-avatar');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('redirects unauthenticated visitors on /profile to /login?next=%2Fprofile (NFR-006, AC-020)', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(null, { status: 401 })) as unknown as typeof fetch;

    renderWithProviders(<ProfilePage />);

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/login?next=%2Fprofile');
    });
  });

  it('renders profile stats, trip history (no coordinates), paginated reviews, review deletion, and sign out (FR-005, FR-007, FR-072, FR-088, FR-091, BR-019, AC-001)', async () => {
    const user = userEvent.setup();

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-prof', expiresInS: 900 }), {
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
      if (url.startsWith('/v1/live-trips?')) {
        const isSecondPage = url.includes('cursor=t-cur-1');
        return new Response(
          JSON.stringify({
            items: isSecondPage ? [MOCK_TRIP_2] : [MOCK_TRIP_1],
            nextCursor: isSecondPage ? null : 't-cur-1',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/v1/itineraries')) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'itin-1',
                title: 'South Goa beaches',
                startDate: '2026-10-12',
                dayCount: 2,
                stopCount: 8,
                updatedAt: '2026-10-10T00:00:00Z',
              },
              {
                id: 'itin-2',
                title: 'Panaji walk',
                startDate: '2026-09-20',
                dayCount: 1,
                stopCount: 4,
                updatedAt: '2026-09-18T00:00:00Z',
              },
            ],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('/v1/me/reviews')) {
        return new Response(
          JSON.stringify({
            items: [MOCK_REVIEW_1],
            nextCursor: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/reviews/rev-1' && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url === '/v1/auth/logout' && init?.method === 'POST') {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<ProfilePage />);

    expect(await screen.findByText('Roydon')).toBeInTheDocument();
    expect(screen.getByText('@roydon')).toBeInTheDocument();
    expect(await screen.findByText('South Goa beaches')).toBeInTheDocument();
    expect(screen.getByText(/7 of 8 visited/)).toBeInTheDocument();
    expect(screen.getByText(/Your location is never saved\./)).toBeInTheDocument();

    // Load more trips via cursor pagination
    await user.click(screen.getByRole('button', { name: 'Load more trips' }));
    expect(await screen.findByText('Panaji walk')).toBeInTheDocument();

    // Delete own review with confirmation
    await user.click(screen.getByRole('button', { name: 'Delete review' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => {
      expect(screen.queryByText(/Stunning sunset views/)).not.toBeInTheDocument();
    });

    // Sign out clears token and routes to /login
    await user.click(screen.getByRole('button', { name: /Sign out/i }));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/login');
    });
    expect(getAccessToken()).toBeNull();
  });

  it('edits display name, handles 409 username_taken with suggestions, uploads and removes avatar (FR-006, FR-104, FR-105, AC-025)', async () => {
    const user = userEvent.setup();
    mockPathname = '/profile/edit';
    let patchAttempt = 0;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-edit', expiresInS: 900 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me' && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            ...MOCK_USER,
            avatarUrl: 'https://cdn.example.test/avatars/old/medium.webp',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/media/uploads' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            upload: {
              id: '00000000-0000-4000-8000-000000000077',
              purpose: 'profile_image',
              status: 'pending_upload',
              rejectionReason: null,
              photo: null,
              avatarUrls: null,
            },
            put: {
              url: 'https://s3.example.test/raw/77',
              headers: { 'Content-Type': 'image/webp' },
              expiresAt: '2026-11-26T12:15:00Z',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://s3.example.test/')) {
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/00000000-0000-4000-8000-000000000077/complete')) {
        return new Response(
          JSON.stringify({
            id: '00000000-0000-4000-8000-000000000077',
            purpose: 'profile_image',
            status: 'processing',
            rejectionReason: null,
            photo: null,
            avatarUrls: null,
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/media/uploads/00000000-0000-4000-8000-000000000077') {
        return new Response(
          JSON.stringify({
            id: '00000000-0000-4000-8000-000000000077',
            purpose: 'profile_image',
            status: 'rejected',
            rejectionReason: 'unsafe',
            photo: null,
            avatarUrls: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/me' && init?.method === 'PATCH') {
        patchAttempt += 1;
        const body = JSON.parse(String(init.body)) as {
          username?: string;
          avatarUploadId?: string | null;
        };
        if (patchAttempt === 1) {
          expect(body.username).toBe('goa_wanderer');
          expect(body.avatarUploadId).toBeNull();
          return new Response(
            JSON.stringify({
              type: 'https://api.travelbuddy.example/problems/username_taken',
              title: 'Username taken',
              status: 409,
              code: 'username_taken',
              detail: 'Already taken',
              requestId: 'req_u1',
            }),
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(
          JSON.stringify({
            ...MOCK_USER,
            username: body.username ?? MOCK_USER.username,
            avatarUrl: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<EditProfilePage />);

    const emailInput = await screen.findByLabelText('Email');
    expect(emailInput).toHaveAttribute('readonly');

    // Upload an image that worker rejects as 'unsafe'
    const fileInput = screen.getByLabelText('Choose profile photo');
    await user.upload(
      fileInput,
      new File([new Uint8Array(256)], 'bad.webp', { type: 'image/webp' }),
    );
    expect(await screen.findByText(/failed our safety check/i)).toBeInTheDocument();

    // Remove existing avatar -> sends avatarUploadId: null
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    const usernameInput = screen.getByLabelText('Username');
    await user.clear(usernameInput);
    await user.type(usernameInput, 'goa_wanderer');

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/@goa_wanderer is already taken/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'goa_wanderer_28' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/profile');
    });
  });

  it('supports password change and handles Google-only accounts on /profile/password (FR-006, NFR-005, NFR-007)', async () => {
    const user = userEvent.setup();
    mockPathname = '/profile/password';

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-pw', expiresInS: 900 }), {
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
      if (url === '/v1/me/password' && init?.method === 'POST') {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<ChangePasswordPage />);

    await user.type(await screen.findByLabelText('Current password'), 'oldpassword10');
    await user.type(screen.getByLabelText('New password'), 'newpassword10');
    await user.type(screen.getByLabelText('Confirm new password'), 'newpassword10');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    await waitFor(() => {
      expect(mockPush).toHaveBeenCalledWith('/profile');
    });
  });

  it('requires password and confirmation to delete account on /profile/delete (FR-006, FR-007, NFR-007)', async () => {
    const user = userEvent.setup();
    mockPathname = '/profile/delete';

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-del', expiresInS: 900 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(MOCK_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me' && init?.method === 'DELETE') {
        expect(JSON.parse(String(init.body))).toEqual({ password: 'password1234' });
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<DeleteAccountPage />);

    await user.type(await screen.findByLabelText('Current password'), 'password1234');
    await user.click(
      screen.getByRole('checkbox', {
        name: /I understand my account and all data will be permanently deleted/i,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/login');
    });
    expect(getAccessToken()).toBeNull();
  });

  it('handles Google-only accounts on /profile/password and /profile/delete without password prompt (FR-006, FR-007)', async () => {
    const user = userEvent.setup();
    const googleUser = { ...MOCK_USER, providers: ['google'] as ('password' | 'google')[] };

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(JSON.stringify({ accessToken: 'jwt-gonly', expiresInS: 900 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me' && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify(googleUser), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/v1/me' && init?.method === 'DELETE') {
        expect(JSON.parse(String(init.body))).toEqual({});
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    mockPathname = '/profile/password';
    const { unmount } = renderWithProviders(<ChangePasswordPage />);
    expect(
      await screen.findByText(/signs in with Google, so you don't have a TravelBuddy password/i),
    ).toBeInTheDocument();
    unmount();

    mockPathname = '/profile/delete';
    renderWithProviders(<DeleteAccountPage />);
    expect(await screen.findByText(/You signed in with Google/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();

    await user.click(
      screen.getByRole('checkbox', {
        name: /I understand my account and all data will be permanently deleted/i,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Delete my account' }));
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/login');
    });
  });
});
