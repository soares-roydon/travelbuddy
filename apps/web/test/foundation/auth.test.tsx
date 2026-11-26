import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAuthSession, getAccessToken } from '@/lib/api';
import { AuthProvider, useAuth } from '@/lib/auth';

const MOCK_USER = {
  id: '00000000-0000-4000-8000-000000000001',
  email: 'roydon@example.com',
  username: 'roydon',
  displayName: 'Roydon',
  avatarUrl: null,
  providers: ['password'] as ('password' | 'google')[],
  createdAt: '2026-11-26T00:00:00Z',
};

function AuthProbe() {
  const { user, status, setSession, setUser, refresh, logout } = useAuth();
  return (
    <div>
      <div data-testid="status">{status}</div>
      <div data-testid="username">{user?.username ?? 'none'}</div>
      <div data-testid="display-name">{user?.displayName ?? 'none'}</div>
      <button
        type="button"
        onClick={() =>
          setSession({
            user: { ...MOCK_USER, username: 'session_user', displayName: 'Session User' },
            accessToken: 'jwt-from-login',
            expiresInS: 900,
          })
        }
      >
        Set Session
      </button>
      <button
        type="button"
        onClick={() => setUser({ ...MOCK_USER, displayName: 'Updated Name' })}
      >
        Update User
      </button>
      <button type="button" onClick={() => void refresh()}>
        Refresh
      </button>
      <button type="button" onClick={() => void logout()}>
        Logout
      </button>
    </div>
  );
}

describe('AuthProvider & useAuth() (FR-001..006, §2.4)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    clearAuthSession();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearAuthSession();
    vi.restoreAllMocks();
  });

  it('hydrates session on mount via POST /v1/auth/refresh and GET /v1/me without touching Web Storage', async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh' && init?.method === 'POST') {
        expect(init.credentials).toBe('include');
        return new Response(
          JSON.stringify({ accessToken: 'hydrated-jwt', expiresInS: 900 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/me') {
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer hydrated-jwt');
        return new Response(JSON.stringify(MOCK_USER), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    expect(screen.getByTestId('status')).toHaveTextContent('loading');

    await waitFor(() => {
      expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    });
    expect(screen.getByTestId('username')).toHaveTextContent('roydon');
    expect(getAccessToken()).toBe('hydrated-jwt');
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('transitions to unauthenticated when refresh cookie is absent or invalid', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          type: 'https://api.travelbuddy.example/problems/invalid_refresh_token',
          title: 'Invalid refresh token',
          status: 401,
          code: 'invalid_refresh_token',
          detail: 'No refresh cookie',
          requestId: 'req_1',
        }),
        { status: 401, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated');
    });
    expect(screen.getByTestId('username')).toHaveTextContent('none');
    expect(getAccessToken()).toBeNull();
  });

  it('supports setSession, setUser, refresh, and logout lifecycle', async () => {
    const user = userEvent.setup();
    let refreshedOnce = false;

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/v1/auth/refresh' && init?.method === 'POST') {
        if (!refreshedOnce) {
          refreshedOnce = true;
          return new Response(null, { status: 401 });
        }
        return new Response(
          JSON.stringify({ accessToken: 'refreshed-jwt', expiresInS: 900 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/me') {
        return new Response(
          JSON.stringify({ ...MOCK_USER, displayName: 'Refreshed Roydon' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/v1/auth/logout' && init?.method === 'POST') {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AuthProvider>
        <AuthProbe />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated');
    });

    await user.click(screen.getByRole('button', { name: 'Set Session' }));
    expect(screen.getByTestId('status')).toHaveTextContent('authenticated');
    expect(screen.getByTestId('username')).toHaveTextContent('session_user');
    expect(getAccessToken()).toBe('jwt-from-login');

    await user.click(screen.getByRole('button', { name: 'Update User' }));
    expect(screen.getByTestId('display-name')).toHaveTextContent('Updated Name');

    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(screen.getByTestId('display-name')).toHaveTextContent('Refreshed Roydon');
    });
    expect(getAccessToken()).toBe('refreshed-jwt');

    await user.click(screen.getByRole('button', { name: 'Logout' }));
    await waitFor(() => {
      expect(screen.getByTestId('status')).toHaveTextContent('unauthenticated');
    });
    expect(screen.getByTestId('username')).toHaveTextContent('none');
    expect(getAccessToken()).toBeNull();
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });
});
