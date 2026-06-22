import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import { User, AuthState } from '../types';

interface AuthContextType extends AuthState {
  login: (user: User) => void;
  updateUser: (user: User) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AuthState>({
    user: null,
    isAuthenticated: false,
    isLoading: true,
  });
  const sessionRequestIdRef = useRef(0);

  useEffect(() => {
    const requestId = sessionRequestIdRef.current + 1;
    sessionRequestIdRef.current = requestId;
    let active = true;

    const verificarSesion = async () => {
      try {
        const user = await invoke<User | null>('get_sesion_actual');
        if (!active || sessionRequestIdRef.current !== requestId) return;
        setState({
          user,
          isAuthenticated: Boolean(user),
          isLoading: false,
        });
      } catch (error) {
        if (!active || sessionRequestIdRef.current !== requestId) return;
        console.error('Error al recuperar sesión actual:', error);
        setState({ user: null, isAuthenticated: false, isLoading: false });
      }
    };
    void verificarSesion();
    return () => {
      active = false;
      sessionRequestIdRef.current += 1;
    };
  }, []);

  const login = useCallback((user: User) => {
    sessionRequestIdRef.current += 1;
    setState({ user, isAuthenticated: true, isLoading: false });
  }, []);

  const updateUser = useCallback((user: User) => {
    sessionRequestIdRef.current += 1;
    setState({ user, isAuthenticated: true, isLoading: false });
  }, []);

  const logout = useCallback(async () => {
    sessionRequestIdRef.current += 1;
    try {
      await invoke('cerrar_sesion_local');
    } catch (error) {
      console.error('Error al cerrar sesión local:', error);
    }

    try {
      const maybeSupabase = (globalThis as { supabase?: { auth?: { signOut?: () => Promise<unknown> } } }).supabase;
      await maybeSupabase?.auth?.signOut?.();
    } catch (error) {
      console.error('Error al cerrar sesión de Supabase:', error);
    }

    localStorage.clear();
    sessionStorage.clear();
    setState({ user: null, isAuthenticated: false, isLoading: false });
  }, []);

  const value = useMemo(
    () => ({ ...state, login, updateUser, logout }),
    [login, logout, state, updateUser],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

// Hook personalizado para usar la seguridad fácilmente
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth debe usarse dentro de un AuthProvider');
  return context;
};
