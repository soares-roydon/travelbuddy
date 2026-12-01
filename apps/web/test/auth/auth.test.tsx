import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SvgDefs } from '@/components/svg/SvgDefs';
import { ToastProvider } from '@/components/ui/Toast';
import LoginPage from '@/app/(auth)/login/page';
import RegisterPage from '@/app/(auth)/register/page';
import { clearAuthSession, getAccessToken } from '@/lib/api';
import { AuthProvider } from '@/lib/auth';

const mockReplace = vi.fn();
const mockPush = vi.fn();
let mockSearchParams = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    replace: mockReplace,
    push: mockPush,
    back: vi.fn(),
  }),
  useSearchParams: () => mockSearchParams,
  usePathname: () => '/login',
}));

const MOCK_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'roydon@example.com',
  username: 'roydon',
  displayName: 'Roydon',
  avatarUrl: null,
  providers: ['password'] as ('password' | 'google')[],
  createdAt: '2026-11-26T00:00:00Z',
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

describe('Auth routes: /login & /register (FR-001..003, FR-104, FR-105, NFR-005, NFR-008, AC-001, AC-025)', () => {
  const originalFetch = globalThis.fetch;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    clearAuthSession();
    localStorage.clear();
    sessionStorage.clear();
    mockReplace.mockReset();
    mockPush.mockReset();
    mockSearchParams = new URLSearchParams();
    URL.createObjectURL = vi.fn(() => 'blob:mock-avatar');
    URL.revokeObjectURL = vi.fn();
    delete window.google;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    clearAuthSession();
    delete window.google;
    vi.restoreAllMocks();
  });

  it('signs in with email and password and ignores unsafe external ?next redirects (FR-002, AC-001)', async () => {
    const user = userEvent.setup();
    mockSearchParams = new URLSearchParams('next=//evil.example/phish');

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/auth/login') {
        return new Response(
          JSON.stringify({
            user: MOCK_USER,
            accessToken: 'jwt-login-1',
            expiresInS: 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<LoginPage />);

    await user.type(screen.getByLabelText('Email'), 'Roydon@Example.com');
    await user.type(screen.getByLabelText('Password'), 'password1234');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/explore');
    });
    expect(getAccessToken()).toBe('jwt-login-1');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('renders generic error on 401 invalid_credentials and handles 429 rate_limited (FR-002, §2.5, §2.8)', async () => {
    const user = userEvent.setup();
    let attempt = 0;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/auth/login') {
        attempt += 1;
        if (attempt === 1) {
          return new Response(
            JSON.stringify({
              type: 'https://api.travelbuddy.example/problems/invalid_credentials',
              title: 'Invalid credentials',
              status: 401,
              code: 'invalid_credentials',
              detail: 'Wrong password',
              requestId: 'req_1',
            }),
            { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(
          JSON.stringify({
            type: 'https://api.travelbuddy.example/problems/rate_limited',
            title: 'Rate limited',
            status: 429,
            code: 'rate_limited',
            detail: 'Too many requests',
            requestId: 'req_2',
          }),
          { status: 429, headers: { 'Content-Type': 'application/problem+json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<LoginPage />);

    await user.type(screen.getByLabelText('Email'), 'roydon@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrongpass123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Incorrect email or password. Please try again.',
    );

    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts');
  });

  it('supports Google OAuth ID token sign-in and surfaces 401 invalid_google_token (FR-003)', async () => {
    const user = userEvent.setup();
    let googleAttempt = 0;

    window.google = {
      accounts: {
        id: {
          initialize: ({ callback }) => {
            window.__testGoogleCallback = callback;
          },
          prompt: () => {
            window.__testGoogleCallback?.({ credential: 'google-id-token-abc' });
          },
        },
      },
    };

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/auth/google') {
        expect(JSON.parse(String(init?.body))).toEqual({ idToken: 'google-id-token-abc' });
        googleAttempt += 1;
        if (googleAttempt === 1) {
          return new Response(
            JSON.stringify({
              type: 'https://api.travelbuddy.example/problems/invalid_google_token',
              title: 'Invalid Google token',
              status: 401,
              code: 'invalid_google_token',
              detail: 'Token verification failed',
              requestId: 'req_g1',
            }),
            { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(
          JSON.stringify({
            user: { ...MOCK_USER, providers: ['google'], username: 'roydon_92a' },
            accessToken: 'jwt-google-1',
            expiresInS: 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<LoginPage />);

    await user.click(screen.getByRole('button', { name: /Continue with Google/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Google sign-in could not be verified',
    );

    await user.click(screen.getByRole('button', { name: /Continue with Google/i }));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/explore');
    });
    expect(getAccessToken()).toBe('jwt-google-1');
  });

  it('enforces 10-char minimum password, handles 409 username_taken with suggestions, and registers (FR-001, FR-104, NFR-005, AC-001, AC-025)', async () => {
    const user = userEvent.setup();
    let registerCalls = 0;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/auth/register') {
        registerCalls += 1;
        const body = JSON.parse(String(init?.body)) as { username: string };
        if (registerCalls === 1) {
          expect(body.username).toBe('goa_wanderer');
          return new Response(
            JSON.stringify({
              type: 'https://api.travelbuddy.example/problems/username_taken',
              title: 'Username taken',
              status: 409,
              code: 'username_taken',
              detail: 'Username already taken',
              requestId: 'req_r1',
            }),
            { status: 409, headers: { 'Content-Type': 'application/problem+json' } },
          );
        }
        return new Response(
          JSON.stringify({
            user: { ...MOCK_USER, username: body.username },
            accessToken: 'jwt-register-1',
            expiresInS: 900,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<RegisterPage />);

    await user.type(screen.getByLabelText('Display name'), 'Roydon');
    await user.type(screen.getByLabelText('Username'), 'GOA_Wanderer');
    await user.type(screen.getByLabelText('Email'), 'roydon@example.com');
    await user.type(screen.getByLabelText('Password'), 'short');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    // Client-side 10-char password check prevents API call
    expect(screen.getByRole('alert')).toHaveTextContent('at least 10 characters');
    expect(registerCalls).toBe(0);

    await user.clear(screen.getByLabelText('Password'));
    await user.type(screen.getByLabelText('Password'), 'password1234');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(/@goa_wanderer is already taken/i)).toBeInTheDocument();
    const suggestionChip = screen.getByRole('button', { name: 'goa_wanderer_28' });
    await user.click(suggestionChip);

    await user.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/explore');
    });
    expect(getAccessToken()).toBe('jwt-register-1');
  });

  it('validates profile photo <= 5 MB on /register and attaches ready upload via PATCH /v1/me (FR-105, NFR-008, AC-025)', async () => {
    const user = userEvent.setup();

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/auth/register') {
        return new Response(
          JSON.stringify({
            user: MOCK_USER,
            accessToken: 'jwt-reg-avatar',
            expiresInS: 900,
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/media/uploads' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({
            upload: {
              id: '00000000-0000-4000-8000-000000000099',
              purpose: 'profile_image',
              status: 'pending_upload',
              rejectionReason: null,
              photo: null,
              avatarUrls: null,
            },
            put: {
              url: 'https://s3.example.test/raw/99',
              headers: { 'Content-Type': 'image/png' },
              expiresAt: '2026-11-26T12:15:00Z',
            },
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://s3.example.test/')) {
        return new Response(null, { status: 200 });
      }
      if (url === '/v1/media/uploads/00000000-0000-4000-8000-000000000099/complete') {
        return new Response(
          JSON.stringify({
            id: '00000000-0000-4000-8000-000000000099',
            purpose: 'profile_image',
            status: 'ready',
            rejectionReason: null,
            photo: null,
            avatarUrls: {
              thumb: 'https://cdn.example.test/avatars/99/thumb.webp',
              medium: 'https://cdn.example.test/avatars/99/medium.webp',
            },
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/me' && init?.method === 'PATCH') {
        expect(JSON.parse(String(init.body))).toEqual({
          avatarUploadId: '00000000-0000-4000-8000-000000000099',
        });
        return new Response(
          JSON.stringify({
            ...MOCK_USER,
            avatarUrl: 'https://cdn.example.test/avatars/99/medium.webp',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<RegisterPage />);

    const fileInput = screen.getByLabelText('Choose profile photo');
    const oversized = new File([new Uint8Array(5_242_881)], 'huge.png', { type: 'image/png' });
    await user.upload(fileInput, oversized);
    expect(await screen.findByRole('alert')).toHaveTextContent('smaller than 5 MB');

    const validFile = new File([new Uint8Array(512)], 'avatar.png', { type: 'image/png' });
    await user.upload(fileInput, validFile);

    await user.type(screen.getByLabelText('Display name'), 'Roydon');
    await user.type(screen.getByLabelText('Username'), 'roydon');
    await user.type(screen.getByLabelText('Email'), 'roydon@example.com');
    await user.type(screen.getByLabelText('Password'), 'password1234');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => {
      expect(mockReplace).toHaveBeenCalledWith('/explore');
    });
  });

  it('uses GIS renderButton on /register when NEXT_PUBLIC_GOOGLE_CLIENT_ID is set (FR-003)', async () => {
    const user = userEvent.setup();
    const prevClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
    process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';

    const promptMock = vi.fn();
    const renderButtonMock = vi.fn((parent: HTMLElement) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Sign up with Google (GIS)';
      btn.addEventListener('click', () => {
        window.__testGoogleCallback?.({ credential: 'gis-rendered-id-token' });
      });
      parent.appendChild(btn);
    });

    window.google = {
      accounts: {
        id: {
          initialize: ({ callback, client_id }) => {
            expect(client_id).toBe('test-google-client-id.apps.googleusercontent.com');
            window.__testGoogleCallback = callback;
          },
          prompt: promptMock,
          renderButton: renderButtonMock,
        },
      },
    };

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      if (url === '/v1/auth/google') {
        expect(JSON.parse(String(init?.body))).toEqual({ idToken: 'gis-rendered-id-token' });
        return new Response(
          JSON.stringify({
            user: { ...MOCK_USER, providers: ['google'], username: 'roydon_gis' },
            accessToken: 'jwt-google-rendered',
            expiresInS: 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    try {
      renderWithProviders(<RegisterPage />);

      await waitFor(() => {
        expect(renderButtonMock).toHaveBeenCalledTimes(1);
      });
      expect(screen.getByRole('button', { name: 'Sign up with Google' })).toBeInTheDocument();
      const gisButton = screen.getByText('Sign up with Google (GIS)');
      await user.click(gisButton);

      await waitFor(() => {
        expect(mockReplace).toHaveBeenCalledWith('/explore');
      });
      expect(promptMock).not.toHaveBeenCalled();
      expect(getAccessToken()).toBe('jwt-google-rendered');
    } finally {
      if (prevClientId === undefined) {
        delete process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
      } else {
        process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID = prevClientId;
      }
    }
  });

  it('surfaces actionable error reasons when GIS prompt fallback is suppressed or unauthorized (FR-003)', async () => {
    const user = userEvent.setup();
    window.google = {
      accounts: {
        id: {
          initialize: () => undefined,
          prompt: (listener) => {
            listener?.({
              isNotDisplayed: () => true,
              getNotDisplayedReason: () => 'unregistered_origin',
            });
          },
        },
      },
    };

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input) === '/v1/auth/refresh') {
        return new Response(null, { status: 401 });
      }
      throw new Error(`Unexpected fetch: ${String(input)}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    renderWithProviders(<RegisterPage />);

    await user.click(screen.getByRole('button', { name: /Sign up with Google/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Google sign-in is not authorized for this origin',
    );
  });
});

declare global {
  interface Window {
    __testGoogleCallback?: (response: { credential?: string }) => void;
  }
}
