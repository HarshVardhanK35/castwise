import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Mail, CircleAlert, Clock, WifiOff } from "lucide-react";

import { login as loginApi, resendVerification } from "../api/auth.js";
import { useAuth } from "../context/useAuth.js";
import AuthLayout from "../components/auth/AuthLayout.jsx";
import AuthField from "../components/auth/AuthField.jsx";
import PasswordField from "../components/auth/PasswordField.jsx";
import AuthErrorBanner from "../components/auth/AuthErrorBanner.jsx";
import AuthHeading from "../components/auth/AuthHeading.jsx";
import GoogleSignIn from "../components/auth/GoogleSignIn.jsx";
import Button from "../components/ui/Button.jsx";
import LoadingOverlay from "../components/loading/LoadingOverlay.jsx";
import { useAsyncAction } from "../hooks/useAsyncAction.js";
import { takeReturnTo } from "../utils/session/sessionExpiry.js";

function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  // The server could not be reached at all (no internet, or the server is down).
  const [unreachable, setUnreachable] = useState(false);
  const [resent, setResent] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  // apiClient.js sends an ended session here with ?expired=1
  const [expired] = useState(() => new URLSearchParams(window.location.search).get("expired") === "1");
  const navigate = useNavigate();
  const location = useLocation();
  const { login, logout, waitForLogout } = useAuth();

  // Explicitly navigating to /login while already logged in logs you out
  // — this page is the one place the user shouldn't still be authenticated.
  useEffect(() => {
    logout();
  }, [logout]);

  const [signIn, signingIn] = useAsyncAction(async () => {
    let response;
    try {
      await waitForLogout();
      response = await loginApi({ email, password });
    } catch {
      setUnreachable(true);
      return;
    }

    if (response.token) {
      login(response.token, response.user);
      navigate(takeReturnTo(location.state?.from));
    } else {
      setError(response.message || "Login failed");
    }
  });

  function handleSubmit(e) {
    e.preventDefault();
    if (signingIn || googleBusy) return;
    setError("");
    setUnreachable(false);
    setResent(false);
    signIn();
  }

  async function handleResend() {
    const response = await resendVerification({ email });
    if (response.message === "Verification email resent") {
      setResent(true);
    } else {
      setError(response.message || "Failed to resend verification email");
    }
  }

  const unverified = error.toLowerCase().includes("verify");

  return (
    <AuthLayout>
      <div className="flex flex-col gap-5">
        <AuthHeading
          title="Sign in"
          subtitle="Welcome back. Enter your details to access your screens."
        />

        {expired && !error && !unreachable && (
          <AuthErrorBanner icon={Clock} tone="amber">
            You were signed out because your session ended. Sign in to continue.
          </AuthErrorBanner>
        )}

        {unreachable && (
          <AuthErrorBanner icon={WifiOff} tone="amber">
            Can&apos;t reach CastWise right now. Check your internet connection and try again in a moment.
          </AuthErrorBanner>
        )}

        {error && (
          <AuthErrorBanner icon={CircleAlert}>
            {error}
            {unverified && (
              <>
                {" "}
                {resent ? (
                  <span className="font-medium">
                    Verification email resent.
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleResend}
                    className="font-medium underline"
                  >
                    Resend verification email
                  </button>
                )}
              </>
            )}
          </AuthErrorBanner>
        )}

        <GoogleSignIn disabled={signingIn} onBusyChange={setGoogleBusy} />

        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <fieldset disabled={signingIn || googleBusy} className="m-0 min-w-0 border-0 p-0 flex flex-col gap-4">
          <AuthField
            id="li-email"
            label="Email"
            icon={Mail}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            autoComplete="email"
          />

          <PasswordField
            id="li-pw"
            label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            autoComplete="current-password"
            labelRight={
              <button
                type="button"
                onClick={() => navigate("/forgot-password")}
                className="text-[13px] font-medium text-accent-blue hover:underline"
              >
                Forgot password?
              </button>
            }
          />
        </fieldset>

        <Button type="submit" className="w-full" disabled={signingIn || googleBusy}>
          {signingIn ? "Signing in…" : "Sign in"}
        </Button>

        <p className="text-center text-text-muted text-[13px] m-0">
          Don't have an account?{" "}
          <button
            type="button"
            onClick={() => navigate("/register")}
            className="font-medium text-accent-blue hover:underline"
          >
            Register
          </button>
        </p>
      </form>
      </div>
      <LoadingOverlay show={signingIn} />
    </AuthLayout>
  );
}

export default Login;
