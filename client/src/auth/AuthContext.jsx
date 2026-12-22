import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useNavigate } from 'react-router';
import { apiRequest, setUnauthorizedHandler } from '../api/client';
import {
  clearStoredToken,
  getStoredToken,
  setStoredToken,
} from '../utils/storage';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const navigate = useNavigate();
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(null);
  const [business, setBusiness] = useState(null);
  const [isInitializing, setIsInitializing] = useState(() =>
    Boolean(getStoredToken()),
  );

  const clearSession = useCallback(() => {
    clearStoredToken();
    setToken(null);
    setUser(null);
    setBusiness(null);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    navigate('/login', { replace: true });
  }, [clearSession, navigate]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession();
      navigate('/login', { replace: true });
    });

    return () => {
      setUnauthorizedHandler(null);
    };
  }, [clearSession, navigate]);

  useEffect(() => {
    const initialToken = getStoredToken();
    if (!initialToken) {
      setIsInitializing(false);
      return;
    }

    const controller = new AbortController();
    let active = true;

    async function restoreSession() {
      try {
        const data = await apiRequest('/api/auth/me', {
          token: initialToken,
          auth: true,
          signal: controller.signal,
        });
        if (!active) return;
        setToken(initialToken);
        setUser(data?.user ?? null);
        setBusiness(data?.business ?? null);
      } catch (err) {
        if (!active || err?.name === 'AbortError') return;
        clearSession();
      } finally {
        if (active) {
          setIsInitializing(false);
        }
      }
    }

    restoreSession();

    return () => {
      active = false;
      controller.abort();
    };
  }, [clearSession]);

  const login = useCallback(async ({ email, password }) => {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      auth: false,
      body: { email, password },
    });

    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setBusiness(data.business);
    return data;
  }, []);

  const register = useCallback(async (payload) => {
    const data = await apiRequest('/api/auth/register', {
      method: 'POST',
      auth: false,
      body: payload,
    });

    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    setBusiness(data.business);
    return data;
  }, []);

  const updateBusiness = useCallback((patch) => {
    setBusiness((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const value = useMemo(
    () => ({
      token,
      user,
      business,
      isAuthenticated: Boolean(token && user),
      isInitializing,
      login,
      register,
      logout,
      updateBusiness,
    }),
    [
      token,
      user,
      business,
      isInitializing,
      login,
      register,
      logout,
      updateBusiness,
    ],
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
