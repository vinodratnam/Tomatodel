import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { LoginPayload, RegisterPayload, SafeUser } from '../types/api';
import { fetchMeRequest, loginRequest, registerRequest } from '../services/auth.service';
import { clearStoredToken, getStoredToken, setStoredToken } from '../utils/storage';

export interface AuthContextValue {
  user: SafeUser | null;
  token: string | null;
  isLoading: boolean;
  login: (payload: LoginPayload) => Promise<SafeUser>;
  register: (payload: RegisterPayload) => Promise<SafeUser>;
  logout: () => void;
  setSession: (token: string, user: SafeUser) => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SafeUser | null>(null);
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [isLoading, setIsLoading] = useState<boolean>(() => Boolean(getStoredToken()));

  const setSession = useCallback((newToken: string, newUser: SafeUser) => {
    setStoredToken(newToken);
    setToken(newToken);
    setUser(newUser);
  }, []);

  const logout = useCallback(() => {
    clearStoredToken();
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }

    let active = true;
    fetchMeRequest()
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (active) logout();
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, logout]);

  const login = useCallback(
    async (payload: LoginPayload): Promise<SafeUser> => {
      const res = await loginRequest(payload);
      setSession(res.token, res.user);
      return res.user;
    },
    [setSession]
  );

  const register = useCallback(
    async (payload: RegisterPayload): Promise<SafeUser> => {
      const res = await registerRequest(payload);
      setSession(res.token, res.user);
      return res.user;
    },
    [setSession]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      token,
      isLoading,
      login,
      register,
      logout,
      setSession,
    }),
    [user, token, isLoading, login, register, logout, setSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
