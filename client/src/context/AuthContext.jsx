import { useCallback, useEffect, useRef, useState } from "react";

import { getMe, refreshAccessToken, logout as logoutApi } from "../api/auth.js";
import { setAccessToken } from "../api/apiClient.js";
import { AuthContext } from "./authContextInstance.js";
import { clearSessionHint, hasSessionHint, setSessionHint } from "../utils/session/sessionHint.js";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  // No "had a session" flag means nobody was signed in here: skip the backend
  // call (it may be asleep) and show the landing page / sign-in at once.
  const [loading, setLoading] = useState(hasSessionHint);
  const authVersion = useRef(0);
  const logoutPending = useRef(null);

  useEffect(() => {
    if (!hasSessionHint()) return;
    const version = authVersion.current;
    let active = true;

    async function bootstrap() {
      // On every fresh page load there's no access token in memory yet —
      // try to silently mint one from the httpOnly refresh cookie before
      // assuming the user is logged out. Wrapped in try/catch: if the
      // backend is unreachable (down, network hiccup), this must still
      // fall through to "not logged in" rather than leaving `loading`
      // stuck true forever — ProtectedRoute renders null while loading,
      // so an uncaught failure here hung the whole app blank indefinitely
      // instead of ever redirecting to /login.
      try {
        const res = await refreshAccessToken();
        if (!active || version !== authVersion.current) return;
        if (!res.token) clearSessionHint();
        if (res.token) {
          setAccessToken(res.token);
          setToken(res.token);
          const me = await getMe();
          if (!active || version !== authVersion.current) return;
          if (me && !me.message) {
            setUser(me);
          }
        }
      } catch {
        // Backend unreachable — treat as logged out, same as a real 401.
      }
      if (active && version === authVersion.current) setLoading(false);
    }
    bootstrap();
    return () => { active = false; };
  }, []);

  const login = useCallback((newToken, newUser) => {
    authVersion.current += 1;
    setSessionHint();
    setAccessToken(newToken);
    setToken(newToken);
    setUser(newUser);
    setLoading(false);
  }, []);

  const logout = useCallback(() => {
    // Clear first, so a late logout response cannot erase a new local session.
    authVersion.current += 1;
    clearSessionHint();
    setAccessToken(null);
    setToken(null);
    setUser(null);
    setLoading(false);
    // Strict Mode and simultaneous expiry actions share the same request.
    if (!logoutPending.current) {
      logoutPending.current = logoutApi().catch(() => {}).finally(() => {
        logoutPending.current = null;
      });
    }
    return logoutPending.current;
  }, []);

  // A pending logout can still clear the cookie on arrival. Login requests
  // wait for it before creating their new session.
  const waitForLogout = useCallback(() => logoutPending.current ?? Promise.resolve(), []);

  return (
    <AuthContext.Provider value={{ user, token, loading, login, logout, waitForLogout }}>
      {children}
    </AuthContext.Provider>
  );
}

// In-memory auth state (no localStorage — that's the XSS fix). On mount,
// silently exchanges the httpOnly refresh cookie for a fresh access token
// so a page reload doesn't log the user out; apiClient.js does the same
// exchange again transparently whenever a request 401s mid-session.
// A "had a session" flag in localStorage (utils/session/sessionHint.js, no token)
// lets a first-time or signed-out visitor skip that call entirely, which
// matters when the backend is asleep. Used by: App.jsx (wraps everything), ProtectedRoute.jsx, Layout.jsx,
// Login.jsx.
