import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, configureApiAuth } from '../services/apiClient';
import * as authService from '../services/authService';
import { disconnectSocket } from '../services/socketClient';

const STAFF_TOKEN_STORAGE_KEY = 'cafeflow_staff_token';

const RETRY_SIGN_IN_CHECK_MS = 10000;

const AuthContext = createContext(null);

function readStoredToken() {
  try {
    return window.sessionStorage.getItem(STAFF_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredToken(token) {
  try {
    if (token) {
      window.sessionStorage.setItem(STAFF_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(STAFF_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => readStoredToken());
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(() => Boolean(readStoredToken()));
  const [sessionError, setSessionError] = useState(null);

  const tokenRef = useRef(token);
  tokenRef.current = token;

  const clearLocalSession = useCallback((errorInfo = null) => {
    disconnectSocket();
    writeStoredToken(null);
    tokenRef.current = null;
    setToken(null);
    setUser(null);
    setSessionError(errorInfo);
  }, []);

  const clearSessionError = useCallback(() => {
    setSessionError(null);
  }, []);

  const validateSessionToken = useCallback(
    async (activeToken) => {
      if (!activeToken) {
        clearLocalSession(null);
        setIsLoading(false);
        return null;
      }

      setIsLoading(true);
      setSessionError(null);

      try {
        const fetchedUser = await authService.getCurrentUser(activeToken);
        if (!fetchedUser) {
          clearLocalSession({
            type: 'auth',
            message: 'Unable to validate your session. Please sign in again.',
          });
          return null;
        }
        setToken(activeToken);
        tokenRef.current = activeToken;
        setUser(fetchedUser);
        return fetchedUser;
      } catch (err) {
        if (err instanceof ApiError && (err.isNetworkError || err.status >= 500 || err.status === 0)) {
          setUser(null);
          setSessionError({
            type: 'network',
            message: err.message,
          });
          return null;
        }

        clearLocalSession({
          type: 'auth',
          message: err?.message || 'Your session expired or was revoked. Please sign in again.',
        });
        return null;
      } finally {
        setIsLoading(false);
      }
    },
    [clearLocalSession]
  );

  useEffect(() => {
    configureApiAuth({
      getToken: () => tokenRef.current,
      onUnauthorized: (message) => {
        clearLocalSession({
          type: 'auth',
          message: message || 'Your session has expired. Please sign in again.',
        });
      },
    });

    return () => {
      configureApiAuth({ onUnauthorized: null });
    };
  }, [clearLocalSession]);

  // Keep user.cafe.branding synced with live branding updates without forcing a page reload
  useEffect(() => {
    const onBrandingUpdate = (event) => {
      const nextBranding = event?.detail;
      if (!nextBranding) return;
      setUser((prev) =>
        prev?.cafe
          ? {
              ...prev,
              cafe: {
                ...prev.cafe,
                branding: { ...(prev.cafe.branding || {}), ...nextBranding },
              },
            }
          : prev
      );
    };
    window.addEventListener('cafeflow:branding-updated', onBrandingUpdate);
    return () => window.removeEventListener('cafeflow:branding-updated', onBrandingUpdate);
  }, []);

  useEffect(() => {
    const initialToken = readStoredToken();
    if (!initialToken) {
      setIsLoading(false);
      return;
    }
    validateSessionToken(initialToken);
  }, [validateSessionToken]);

  // Opened without a connection: keep trying, so a kitchen screen comes back by itself
  useEffect(() => {
    if (sessionError?.type !== 'network' || !token) return undefined;
    const timer = window.setTimeout(() => validateSessionToken(tokenRef.current), RETRY_SIGN_IN_CHECK_MS);
    return () => window.clearTimeout(timer);
  }, [sessionError, token, validateSessionToken]);

  const login = useCallback(async ({ email, password, cafeId, cafeSlug }) => {
    const result = await authService.login({ email, password, cafeId, cafeSlug });

    if (result.requiresCafeSelection) {
      return result;
    }

    if (!result.token || !result.user) {
      throw new ApiError('Unexpected authentication response from server.', { status: 500 });
    }

    writeStoredToken(result.token);
    tokenRef.current = result.token;
    setToken(result.token);
    setUser(result.user);
    setSessionError(null);

    return result;
  }, []);

  const register = useCallback(async (payload) => {
    const result = await authService.registerCafeOwner(payload);
    if (!result.token || !result.user) {
      throw new ApiError('Unexpected registration response from server.', { status: 500 });
    }

    writeStoredToken(result.token);
    tokenRef.current = result.token;
    setToken(result.token);
    setUser(result.user);
    setSessionError(null);

    return result;
  }, []);

  const logout = useCallback(
    async ({ allSessions = false } = {}) => {
      const currentToken = tokenRef.current;
      try {
        if (currentToken) {
          await authService.logout(currentToken, { allSessions });
        }
      } catch {
        // Always clear local session even if token is already expired or server unreachable
      } finally {
        clearLocalSession(null);
      }
    },
    [clearLocalSession]
  );

  const refreshUser = useCallback(async () => {
    const activeToken = tokenRef.current || readStoredToken();
    return validateSessionToken(activeToken);
  }, [validateSessionToken]);

  /**
   * Asks the server whether this sign-in still counts, without showing a loading screen. Signs out
   * with the server's reason when it doesn't, and returns false. A failed check changes nothing.
   */
  const recheckSession = useCallback(async () => {
    const activeToken = tokenRef.current;
    if (!activeToken) return false;
    try {
      await authService.getCurrentUser(activeToken);
      return true;
    } catch (err) {
      if (err?.status !== 401 && err?.status !== 403) return true;
      if (tokenRef.current === activeToken) {
        clearLocalSession({
          type: 'auth',
          message: err.message || 'Your session has expired. Please sign in again.',
        });
      }
      return false;
    }
  }, [clearLocalSession]);

  const isAuthenticated = Boolean(token && user);

  const value = useMemo(
    () => ({
      user,
      token,
      isAuthenticated,
      isLoading,
      sessionError,
      clearSessionError,
      login,
      register,
      logout,
      refreshUser,
      recheckSession,
    }),
    [user, token, isAuthenticated, isLoading, sessionError, clearSessionError, login, register, logout, refreshUser, recheckSession]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
