'use client';

import type { AuthResult, User } from '@travelbuddy/contracts';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  api,
  clearAuthSession,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
  setOnSessionExpired,
  subscribeAccessToken,
} from '@/lib/api';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

export interface AuthContextValue {
  user: User | null;
  status: AuthStatus;
  setSession: (auth: AuthResult) => void;
  setUser: (user: User | null) => void;
  refresh: () => Promise<User | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Hydrates and shares authentication state across all feature slices using
 * the httpOnly `tb_refresh` cookie and in-memory access JWT (never Web Storage).
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUserState] = useState<User | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const hydratedRef = useRef(false);

  const hydrateSession = useCallback(async (): Promise<User | null> => {
    const token = await refreshAccessToken();
    if (!token) {
      clearAuthSession();
      setUserState(null);
      setStatus('unauthenticated');
      return null;
    }

    try {
      const me = await api.me.get();
      setUserState(me);
      setStatus('authenticated');
      return me;
    } catch {
      clearAuthSession();
      setUserState(null);
      setStatus('unauthenticated');
      return null;
    }
  }, []);

  useEffect(() => {
    let active = true;

    setOnSessionExpired(() => {
      if (!active) return;
      setUserState(null);
      setStatus('unauthenticated');
    });

    const unsubscribe = subscribeAccessToken((token) => {
      if (!active || !hydratedRef.current) return;
      if (token === null) {
        setUserState(null);
        setStatus('unauthenticated');
      }
    });

    void hydrateSession().finally(() => {
      if (active) {
        hydratedRef.current = true;
      }
    });

    return () => {
      active = false;
      hydratedRef.current = false;
      unsubscribe();
      setOnSessionExpired(null);
    };
  }, [hydrateSession]);

  const setSession = useCallback((auth: AuthResult) => {
    hydratedRef.current = true;
    setAccessToken(auth.accessToken);
    setUserState(auth.user);
    setStatus('authenticated');
  }, []);

  const setUser = useCallback((nextUser: User | null) => {
    setUserState(nextUser);
    if (nextUser === null) {
      setStatus('unauthenticated');
    } else if (getAccessToken()) {
      setStatus('authenticated');
    }
  }, []);

  const refresh = useCallback(async (): Promise<User | null> => {
    const me = await hydrateSession();
    hydratedRef.current = true;
    return me;
  }, [hydrateSession]);

  const logout = useCallback(async (): Promise<void> => {
    try {
      await api.auth.logout();
    } finally {
      setUserState(null);
      setStatus('unauthenticated');
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      status,
      setSession,
      setUser,
      refresh,
      logout,
    }),
    [user, status, setSession, setUser, refresh, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
