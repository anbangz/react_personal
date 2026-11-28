import * as React from "react";
import { useLocation } from "react-router-dom";
import { AdminUser, getMe, loginUrl, logout, subscribeUnauthorized } from "../api/admin";
import { apexRedirectUrl } from "../admin/canonicalHost";
import { navigateTo, replaceTo } from "../admin/navigate";

export type AuthState =
  | { status: "loading" }
  // The session check failed (e.g. 503 or offline): unknown, not signed out.
  | { status: "unavailable"; message: string }
  | { status: "signedOut"; expired?: boolean }
  | { status: "signedIn"; user: AdminUser };

export interface AuthContextValue {
  auth: AuthState;
  /** Checks the session again (e.g. Retry after "unavailable"). */
  recheck: () => void;
  /** Full-page sign-in that comes back to `returnTo`. */
  signIn: (returnTo: string) => void;
  /** Ends the session; rejects (and stays signed in) when the API call fails. */
  signOut: () => Promise<void>;
}

/**
 * Set in browsers that have signed in before. Without it the session is checked
 * only on /admin, so anonymous visitors never call /auth/me.
 */
export const AUTH_HINT_KEY = "auth:signedInHint";

/**
 * `?signin=1` on the apex: sign-in started on www, where the hint can't be stored
 * for the apex (storage is per origin), so it is started again here.
 */
const SIGN_IN_PARAM = "signin";

function hasHint(): boolean {
  try {
    return window.localStorage.getItem(AUTH_HINT_KEY) !== null;
  } catch {
    return false;
  }
}

function setHint(present: boolean): void {
  try {
    if (present) {
      window.localStorage.setItem(AUTH_HINT_KEY, "1");
    } else {
      window.localStorage.removeItem(AUTH_HINT_KEY);
    }
  } catch {
    // Storage disabled: the session is then only checked on /admin.
  }
}

/** Only leave the SPA for a real web URL (never e.g. a `javascript:` URL). */
function isHttpUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
}

function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/");
}

// "unchecked": no hint and no check yet; shown as signed out, or as loading on /admin.
type InternalState = AuthState | { status: "unchecked" };

function initialState(): InternalState {
  // On www the API's CORS refuses every call, so never check there.
  if (apexRedirectUrl(window.location) !== null) return { status: "signedOut" };
  return hasHint() ? { status: "loading" } : { status: "unchecked" };
}

const AuthContext = React.createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { pathname, search } = useLocation();
  const onAdminPath = isAdminPath(pathname);
  const [state, setState] = React.useState<InternalState>(initialState);

  React.useEffect(() => {
    if (state.status === "unchecked" && onAdminPath) {
      setState({ status: "loading" });
    }
  }, [state.status, onAdminPath]);

  React.useEffect(() => {
    if (state.status !== "loading") return;
    let cancelled = false;
    getMe()
      .then((user) => {
        if (cancelled) return;
        setHint(user !== null);
        setState(user ? { status: "signedIn", user } : { status: "signedOut" });
      })
      .catch((err: Error) => {
        if (!cancelled) setState({ status: "unavailable", message: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [state.status]);

  // Any 401 from an admin call (expired or revoked session) signs out everywhere.
  React.useEffect(
    () =>
      subscribeUnauthorized(() => {
        setHint(false);
        setState({ status: "signedOut", expired: true });
      }),
    []
  );

  const recheck = React.useCallback(() => {
    setState({ status: "loading" });
  }, []);

  const signIn = React.useCallback((returnTo: string) => {
    const apexUrl = apexRedirectUrl({
      hostname: window.location.hostname,
      pathname: returnTo,
      search: `?${SIGN_IN_PARAM}=1`,
      hash: "",
    });
    if (apexUrl !== null) {
      navigateTo(apexUrl);
      return;
    }
    setHint(true);
    navigateTo(loginUrl(returnTo));
  }, []);

  // Finish a sign-in that started on www. Read once, on first load. The
  // ?signin=1 entry is replaced so Back from WorkOS can't restart sign-in.
  const [startSignIn] = React.useState(
    () => new URLSearchParams(search).get(SIGN_IN_PARAM) === "1"
  );
  const [startPath] = React.useState(pathname);
  React.useEffect(() => {
    if (!startSignIn) return;
    setHint(true);
    replaceTo(loginUrl(startPath));
  }, [startSignIn, startPath]);

  const signOut = React.useCallback(async () => {
    const logoutUrl = await logout();
    setHint(false);
    setState({ status: "signedOut" });
    if (isHttpUrl(logoutUrl)) navigateTo(logoutUrl);
  }, []);

  const auth: AuthState = React.useMemo(() => {
    if (state.status !== "unchecked") return state;
    return onAdminPath ? { status: "loading" } : { status: "signedOut" };
  }, [state, onAdminPath]);

  const value = React.useMemo(
    () => ({ auth, recheck, signIn, signOut }),
    [auth, recheck, signIn, signOut]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const value = React.useContext(AuthContext);
  if (value === null) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }
  return value;
}
