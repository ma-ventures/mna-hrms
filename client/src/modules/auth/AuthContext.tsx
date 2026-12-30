import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { hideAppSplash } from '../../components/pwa/appSplash';
import type { ActiveDevice, User, LoginPayload } from './types';
import { authApi } from './auth.api';
import {
  clearAccessToken,
  refreshSession,
  setAccessToken,
  type SessionEndReason,
} from '../../services/httpClient';

/** Sign-in stopped before it happened: the account is in use on other devices. */
export class AccountInUseError extends Error {
  readonly devices: ActiveDevice[];
  constructor(devices: ActiveDevice[]) {
    super('This account is in use on another device.');
    this.name = 'AccountInUseError';
    this.devices = devices;
  }
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  loading: boolean;
  employeeMode: boolean;
  canSwitchToEmployeeMode: boolean;
  toggleEmployeeMode: () => void;
  hasPermission: (permission: string) => boolean;
  /**
   * Resolves with the signed-in profile (firstLogin is set only on the very first sign-in).
   * Throws AccountInUseError if the account is in use elsewhere, unless `signOutOthers` is set.
   */
  login: (email: string, password: string, signOutOthers?: boolean) => Promise<User>;
  logout: () => void;
  /** Set when the session ended on its own (expired, signed out elsewhere); drives the "session ended" screen. */
  sessionEnded: { reason: SessionEndReason; name?: string } | null;
  dismissSessionEnded: () => void;
  /** Called when the Grand Final Quiz is passed: lifts the induction-only lock right away. */
  completeInduction: () => void;
  /** Called when the "induction completed" screen after a Super Admin override has been seen. */
  acknowledgeInductionCompletion: () => void;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Installed app: drop the launch screen once the first sign-in check is done.
  useEffect(() => {
    if (!loading) hideAppSplash();
  }, [loading]);
  const [employeeMode, setEmployeeMode] = useState<boolean>(
    () => sessionStorage.getItem('mna_employee_mode') === '1',
  );
  const [sessionEnded, setSessionEnded] = useState<AuthContextValue['sessionEnded']>(null);

  useEffect(() => {
    let active = true;
    const savedUser = localStorage.getItem('mna_user');
    if (savedUser) {
      try {
        setUser(JSON.parse(savedUser));
      } catch {
        localStorage.removeItem('mna_user');
      }
    }

    const savedName = (() => {
      try {
        return savedUser ? (JSON.parse(savedUser).name as string) : undefined;
      } catch {
        return undefined;
      }
    })();

    // Silently restore the in-memory access token from the HttpOnly refresh cookie on reload.
    let retryTimer: number | undefined;
    const restore = async (attempt: number): Promise<void> => {
      const result = await refreshSession();
      if (!active) return;
      if (result.token) {
        setToken(result.token);
        const freshProfile = await authApi.getMe().catch(() => null);
        if (active && freshProfile) {
          setUser(freshProfile);
          localStorage.setItem('mna_user', JSON.stringify(freshProfile));
        }
        setLoading(false);
        return;
      }
      if (result.reason === 'network' && savedUser) {
        // Server unreachable (restarting, Wi-Fi blip): stay signed in and try again
        // instead of throwing the user out. Give up after ~1 minute.
        setLoading(false);
        if (attempt < 12) retryTimer = window.setTimeout(() => void restore(attempt + 1), 5000);
        return;
      }
      setUser(null);
      setToken(null);
      localStorage.removeItem('mna_user');
      // They were signed in before this reload: explain instead of silently showing the login page.
      if (savedUser) setSessionEnded({ reason: result.reason === 'network' ? 'expired' : result.reason ?? 'expired', name: savedName });
      setLoading(false);
    };
    void restore(0);

    const onExpired = (event: Event) => {
      const reason = (event as CustomEvent<{ reason?: SessionEndReason }>).detail?.reason ?? 'expired';
      setUser((prev) => {
        if (prev) setSessionEnded({ reason, name: prev.name });
        return null;
      });
      setToken(null);
      clearAccessToken();
    };
    const onRefreshed = (event: Event) => {
      const detail = (event as CustomEvent<{ token?: string; user?: User }>).detail;
      if (detail?.token) setToken(detail.token);
      if (detail?.user) setUser(detail.user);
    };
    window.addEventListener('auth:expired', onExpired);
    window.addEventListener('auth:refreshed', onRefreshed);
    return () => {
      active = false;
      window.clearTimeout(retryTimer);
      window.removeEventListener('auth:expired', onExpired);
      window.removeEventListener('auth:refreshed', onRefreshed);
    };
  }, []);

  // `loading` stays false here: it swaps the login page for the loading screen, which would
  // lose the typed email, the error and the "in use on another device" question.
  const login = async (email: string, password: string, signOutOthers = false) => {
    const payload: LoginPayload = {
      email: email.trim(),
      password,
    };

    const res = await authApi.login(payload, !signOutOthers);
    if (res?.inUseOn?.length) throw new AccountInUseError(res.inUseOn);

    const accessToken =
      res?.accessToken ||
      res?.access_token ||
      res?.data?.accessToken ||
      res?.data?.access_token;

    if (!accessToken) {
      throw new Error('Authentication failed: no access token returned by server.');
    }

    setAccessToken(accessToken);

    const profile = res.user || res.data?.user || (await authApi.getMe());
    if (!profile) {
      throw new Error('Authentication failed: unable to load user profile.');
    }

    sessionStorage.removeItem('hrms_live_punches_view'); // the dashboard picks list or map again
    setUser(profile);
    setToken(accessToken);
    setSessionEnded(null);
    setEmployeeMode(false);
    sessionStorage.removeItem('mna_employee_mode');
    localStorage.setItem('mna_user', JSON.stringify(profile));
    return profile;
  };

  const logout = () => {
    authApi.logout().catch(() => {});
    clearAccessToken();
    setUser(null);
    setToken(null);
    setEmployeeMode(false);
    sessionStorage.removeItem('mna_employee_mode');
    localStorage.removeItem('mna_user');
    localStorage.removeItem('mna_token');
    localStorage.removeItem('mna_refresh_token');
    localStorage.removeItem('mna_cal_recent'); // Attendance calendar's recent searches
  };

  const completeInduction = () => {
    setUser((prev) => {
      if (!prev?.inductionPending) return prev;
      const next = { ...prev, inductionPending: false };
      localStorage.setItem('mna_user', JSON.stringify(next));
      return next;
    });
  };

  const acknowledgeInductionCompletion = () => {
    setUser((prev) => {
      if (!prev?.inductionCompletionUnseen) return prev;
      const next = { ...prev, inductionCompletionUnseen: false };
      localStorage.setItem('mna_user', JSON.stringify(next));
      return next;
    });
  };

  const canSwitchToEmployeeMode =
    user?.role === 'HR_ADMIN' ||
    user?.role === 'HR_COORDINATOR' ||
    user?.role === 'TEAM_LEADER';

  const toggleEmployeeMode = () => {
    if (!canSwitchToEmployeeMode) return;
    setEmployeeMode((prev) => {
      const next = !prev;
      if (next) {
        sessionStorage.setItem('mna_employee_mode', '1');
      } else {
        sessionStorage.removeItem('mna_employee_mode');
      }
      return next;
    });
  };

  const hasPermission = (permission: string): boolean => {
    if (!user) return false;
    if (canSwitchToEmployeeMode && employeeMode) return false;
    if (user.role === 'SUPER_ADMIN') return true;
    return Array.isArray(user.permissions) && user.permissions.includes(permission);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        employeeMode: Boolean(canSwitchToEmployeeMode && employeeMode),
        canSwitchToEmployeeMode,
        toggleEmployeeMode,
        hasPermission,
        login,
        logout,
        sessionEnded,
        dismissSessionEnded: () => setSessionEnded(null),
        completeInduction,
        acknowledgeInductionCompletion,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
