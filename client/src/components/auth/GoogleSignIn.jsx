import { useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CircleAlert, X } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";

import { googleSignIn, resendVerification, startGoogleSignIn } from "../../api/auth.js";
import { useAuth } from "../../context/useAuth.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { loadGoogleIdentity } from "../../utils/session/loadGoogleIdentity.js";
import { takeReturnTo } from "../../utils/session/sessionExpiry.js";
import { MAX_FIRST_NAME, MAX_LAST_NAME } from "../../utils/validation/limits.js";
import AuthField from "./AuthField.jsx";
import PasswordField from "./PasswordField.jsx";
import AuthErrorBanner from "./AuthErrorBanner.jsx";
import TermsAcceptance from "./TermsAcceptance.jsx";
import Button from "../ui/Button.jsx";
import LoadingOverlay from "../loading/LoadingOverlay.jsx";

export default function GoogleSignIn({ disabled = false, onBusyChange }) {
  const [status, setStatus] = useState("loading");
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState(null);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [verificationNotice, setVerificationNotice] = useState("");
  const buttonHost = useRef(null);
  const credential = useRef(""); // Provider token stays in memory only.
  const credentialHandler = useRef(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const { login, waitForLogout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; credential.current = ""; };
  }, []);

  const [submit, busy] = useAsyncAction(async (extra = {}) => {
    if (inFlight.current || !credential.current) return;
    inFlight.current = true;
    onBusyChange?.(true);
    setError("");
    try {
      await waitForLogout();
      if (!mounted.current) return;
      const result = await googleSignIn({ credential: credential.current, ...extra });
      if (!mounted.current) return;
      if (result.token && result.user) {
        credential.current = "";
        login(result.token, result.user);
        navigate(takeReturnTo(location.state?.from), { replace: true });
        return;
      }
      if (result.email) setEmail(result.email);
      if (result.code === "GOOGLE_LINK_REQUIRED") {
        setStep("link");
      } else if (result.code === "GOOGLE_TERMS_REQUIRED") {
        setFirstName(result.profile?.firstName ?? "");
        setLastName(result.profile?.lastName ?? "");
        setAgreed(false);
        setStep("signup");
      } else if (result.code === "GOOGLE_PROFILE_REQUIRED") {
        setStep("signup");
        setError(result.message);
      } else if (result.code === "GOOGLE_VERIFICATION_REQUIRED") {
        credential.current = "";
        setPassword("");
        setStep("verify");
        setVerificationNotice(result.message);
      } else {
        setError(result.message || "Google sign-in failed. Please try again.");
        if (result.code === "GOOGLE_RESTART_REQUIRED") {
          credential.current = "";
          setPassword("");
          setStep(null);
          setStatus("error");
        }
      }
    } catch {
      if (mounted.current) setError("Can't reach CastWise right now. Check your connection and try again.");
    } finally {
      inFlight.current = false;
      if (mounted.current) onBusyChange?.(false);
    }
  });

  async function receiveCredential(value) {
    if (disabled || inFlight.current || !mounted.current) return;
    if (typeof value !== "string" || !value) {
      setError("Google did not return a credential. Please try again.");
      return;
    }
    credential.current = value;
    setPassword("");
    setAgreed(false);
    await submit();
  }

  // Keep the SDK callback current without reinitializing it on each keystroke.
  useEffect(() => { credentialHandler.current = receiveCredential; });

  useEffect(() => {
    let active = true;
    let observer;
    const controller = new AbortController();
    const host = buttonHost.current;

    async function prepare() {
      try {
        const sdk = await loadGoogleIdentity();
        await waitForLogout();
        if (!active) return;
        // Wait until after the shared SDK load so Strict Mode's discarded
        // mount cannot issue a competing nonce/cookie request.
        const result = await startGoogleSignIn(controller.signal);
        if (!active) return;
        if (!result.nonce || !result.clientId) {
          throw new Error(result.message || "Google sign-in is unavailable. You can still sign in with email.");
        }
        sdk.initialize({
          client_id: result.clientId,
          nonce: result.nonce,
          auto_select: false,
          ux_mode: "popup",
          callback: (result) => {
            if (active) credentialHandler.current?.(result.credential);
          },
        });
        let lastWidth = 0;
        const render = () => {
          if (!active || !host) return;
          const width = Math.max(200, Math.min(400, Math.floor(host.clientWidth)));
          if (width === lastWidth) return;
          lastWidth = width;
          host.replaceChildren();
          sdk.renderButton(host, {
            type: "standard", theme: "outline", size: "large",
            shape: "rectangular", text: "continue_with", width, locale: "en",
          });
        };
        render();
        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(render);
          observer.observe(host);
        }
        setStatus("ready");
      } catch (err) {
        if (active) {
          setError(err.message || "Couldn't load Google sign-in. Please retry.");
          setStatus("error");
        }
      }
    }
    prepare();
    return () => {
      active = false;
      controller.abort();
      observer?.disconnect();
      host?.replaceChildren();
    };
  }, [attempt, waitForLogout]);

  function closeDialog() {
    if (busy || resending) return;
    credential.current = "";
    setPassword("");
    setAgreed(false);
    setError("");
    setStep(null);
    if (step === "verify") {
      setStatus("loading");
      setAttempt((value) => value + 1);
    }
  }

  function retry() {
    setError("");
    setStatus("loading");
    setAttempt((value) => value + 1);
  }

  function handleSubmit(event) {
    event.preventDefault();
    event.stopPropagation();
    if (step === "signup") {
      if (!agreed) {
        setError("Please accept the Terms of Use, Acceptable Use rules and Privacy Policy.");
        return;
      }
      submit({ termsAccepted: true, firstName, lastName });
    } else if (step === "link") {
      submit({ password });
    }
  }

  const [resend, resending] = useAsyncAction(async () => {
    setError("");
    try {
      const result = await resendVerification({ email });
      if (result.message === "Verification email resent") {
        setVerificationNotice("Verification email resent. Open the link in your inbox, then continue with Google again.");
      } else setError(result.message || "Couldn't resend verification. Please try again.");
    } catch {
      setError("Couldn't send verification. Check your connection and try again.");
    }
  });

  return (
    <>
      <div className="flex flex-col gap-3">
        <div className="relative min-h-10" aria-busy={status === "loading" || busy}>
          <div
            ref={buttonHost}
            tabIndex={-1}
            aria-label="Google sign-in"
            inert={disabled || busy || !!step}
            className={`min-h-10 w-full rounded-lg focus-visible:outline-2 focus-visible:outline-accent-blue ${status !== "ready" ? "invisible" : ""} ${disabled || busy || step ? "pointer-events-none opacity-50" : ""}`}
          />
          {status === "loading" && <p role="status" className="absolute inset-0 flex items-center justify-center m-0 text-sm text-text-muted">Loading Google sign-in...</p>}
        </div>
        {!step && error && <div role="alert"><AuthErrorBanner icon={CircleAlert}>{error}</AuthErrorBanner></div>}
        {status === "error" && <button type="button" onClick={retry} disabled={disabled || busy} className="text-sm text-accent-blue hover:underline disabled:opacity-50">Retry Google sign-in</button>}
        <div className="flex items-center gap-3 text-xs text-text-muted">
          <span className="h-px flex-1 bg-border-muted" />
          <span>or continue with email</span>
          <span className="h-px flex-1 bg-border-muted" />
        </div>
      </div>

      <Dialog.Root open={!!step} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" />
          <Dialog.Content
            className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 w-[420px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-32px)] overflow-y-auto rounded-2xl border border-border-muted bg-bg-panel p-5 sm:p-6 shadow-2xl"
            onCloseAutoFocus={(event) => { event.preventDefault(); buttonHost.current?.focus(); }}
          >
            <div className="flex items-start justify-between gap-3">
              <Dialog.Title className="m-0 text-lg font-semibold text-text-primary">
                {step === "link" ? "Connect your existing account" : step === "verify" ? "Verify your email" : "Finish creating your account"}
              </Dialog.Title>
              <Dialog.Close disabled={busy || resending} aria-label="Close Google sign-in" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-muted hover:bg-bg-hover hover:text-text-primary disabled:opacity-40"><X size={18} /></Dialog.Close>
            </div>
            <Dialog.Description className="mt-2 mb-4 text-sm text-text-muted">
              {step === "link" ? "This email already has a CastWise account. Enter its password once to connect Google and keep your existing data." : step === "verify" ? verificationNotice : "Confirm your name and accept the policies to get started. No CastWise password is needed."}
            </Dialog.Description>
            {email && <p className="mb-4 mt-0 break-all rounded-lg border border-border-muted bg-bg-primary px-3 py-2 text-sm text-text-primary">{email}</p>}
            {error && <div role="alert" className="mb-4"><AuthErrorBanner icon={CircleAlert}>{error}</AuthErrorBanner></div>}
            {step === "verify" ? (
              <div className="flex flex-col gap-3">
                <Button type="button" onClick={resend} disabled={resending}>{resending ? "Sending..." : "Resend verification email"}</Button>
                <button type="button" onClick={closeDialog} disabled={resending} className="text-sm text-accent-blue hover:underline">Back to sign in</button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <fieldset disabled={busy} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
                  {step === "link" ? (
                    <PasswordField id="google-link-password" label="CastWise password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" placeholder="Enter your existing password" />
                  ) : (
                    <>
                      <AuthField id="google-first-name" label="First name" value={firstName} onChange={(event) => setFirstName(event.target.value)} maxLength={MAX_FIRST_NAME} autoComplete="given-name" />
                      <AuthField id="google-last-name" label="Last name (optional)" value={lastName} onChange={(event) => setLastName(event.target.value)} maxLength={MAX_LAST_NAME} autoComplete="family-name" required={false} />
                      <TermsAcceptance checked={agreed} onChange={setAgreed} disabled={busy} />
                    </>
                  )}
                  <Button type="submit" disabled={busy}>{busy ? "Please wait..." : step === "link" ? "Link Google and sign in" : "Create account"}</Button>
                </fieldset>
                <button type="button" onClick={closeDialog} disabled={busy} className="text-sm text-text-muted hover:text-text-primary disabled:opacity-40">Cancel</button>
              </form>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <LoadingOverlay show={busy || resending} />
    </>
  );
}
