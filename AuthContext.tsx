import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiRequest, ApiError } from '../lib/api';
import type { AuthUser } from '../types';

interface HealthStatus {
  status: 'ready' | 'setup_required';
  databaseConfigured: boolean;
  databaseConnected: boolean;
  hasAdmin: boolean;
  canClaimFirstAdmin: boolean;
  serverTimeKarachi: string;
  serverDateKarachi: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  health: HealthStatus | null;
  serverTimeKarachi: string;
  refreshAuth: () => Promise<void>;
  login: (email: string, password: string) => Promise<AuthUser>;
  setupFirstAdmin: (name: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [serverTimeKarachi, setServerTimeKarachi] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const refreshAuth = useCallback(async () => {
    try {
      const h = await apiRequest<HealthStatus>('/api/health');
      setHealth(h);
      setServerTimeKarachi(h.serverTimeKarachi);

      if (h.databaseConnected) {
        try {
          const me = await apiRequest<{ user: AuthUser; serverTimeKarachi: string }>('/api/auth/me');
          setUser(me.user);
          setServerTimeKarachi(me.serverTimeKarachi);
        } catch (err) {
          if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
            setUser(null);
          }
        }
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAuth();
  }, [refreshAuth]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await apiRequest<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setUser(res.user);
    return res.user;
  }, []);

  const setupFirstAdmin = useCallback(async (name: string, email: string, password: string) => {
    const res = await apiRequest<{ user: AuthUser }>('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    });
    setUser(res.user);
    setHealth((prev) =>
      prev ? { ...prev, hasAdmin: true, canClaimFirstAdmin: false } : prev
    );
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        health,
        serverTimeKarachi,
        refreshAuth,
        login,
        setupFirstAdmin,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider.');
  }
  return ctx;
}
