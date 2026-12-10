import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Mail, CircleAlert } from "lucide-react";

import { register } from "../api/auth.js";
import AuthLayout from "../components/auth/AuthLayout.jsx";
import AuthField from "../components/auth/AuthField.jsx";
import AuthEmailSentModal from "../components/auth/AuthEmailSentModal.jsx";
import AuthErrorBanner from "../components/auth/AuthErrorBanner.jsx";
import AuthHeading from "../components/auth/AuthHeading.jsx";
import GoogleSignIn from "../components/auth/GoogleSignIn.jsx";
import TermsAcceptance from "../components/auth/TermsAcceptance.jsx";
import PasswordField from "../components/auth/PasswordField.jsx";
import PasswordRequirementsList from "../components/auth/PasswordRequirementsList.jsx";
import PasswordMatchHint from "../components/auth/PasswordMatchHint.jsx";
import Button from "../components/ui/Button.jsx";
import LoadingOverlay from "../components/loading/LoadingOverlay.jsx";
import { getPasswordRules } from "../utils/validation/passwordRules.js";
import { MAX_FIRST_NAME, MAX_LAST_NAME } from "../utils/validation/limits.js";
import { useAsyncAction } from "../hooks/useAsyncAction.js";

function Register() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const navigate = useNavigate();

  const rules = getPasswordRules(password);

  const hasConfirm = confirmPassword.length > 0;
  const matches = hasConfirm && confirmPassword === password;
  const mismatches = hasConfirm && confirmPassword !== password;

  const [createAccount, loading] = useAsyncAction(async () => {
    try {
      const response = await register({ firstName, lastName, email, password });
      if (response.message) {
        setError(response.message);
        return;
      }
      setModalOpen(true);
    } catch {
      setError("Can't reach CastWise right now. Check your connection and try again.");
    }
  });

  function handleSubmit(e) {
    e.preventDefault();
    if (loading || googleBusy) return;
    setError("");

    if (mismatches) {
      setError("Passwords don't match");
      return;
    }

    if (!agreed) {
      setError("Please accept the Terms of Use, the Acceptable Use rules and the Privacy Policy to create an account");
      return;
    }

    createAccount();
  }

  return (
    <AuthLayout>
      <div className="flex flex-col gap-4">
        <AuthHeading
          title="Create your account"
          subtitle="Start managing your screens in a few minutes."
        />

        <GoogleSignIn disabled={loading} onBusyChange={setGoogleBusy} />

        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {error && <AuthErrorBanner icon={CircleAlert}>{error}</AuthErrorBanner>}

        <fieldset disabled={loading || googleBusy} className="m-0 min-w-0 border-0 p-0 flex flex-col gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <AuthField
              id="rg-fn"
              label="First name"
              value={firstName}
              maxLength={MAX_FIRST_NAME}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="Alex"
              autoComplete="given-name"
            />
            <AuthField
              id="rg-ln"
              label="Last name (optional)"
              value={lastName}
              maxLength={MAX_LAST_NAME}
              onChange={(e) => setLastName(e.target.value)}
              placeholder="Morgan"
              autoComplete="family-name"
              required={false}
            />
          </div>

          <AuthField
            id="rg-email"
            label="Email"
            icon={Mail}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            autoComplete="email"
          />

          <div className="flex flex-col gap-1.5">
            <PasswordField
              id="rg-pw"
              label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a password"
              autoComplete="new-password"
            />
            <PasswordRequirementsList rules={rules} variant="inline" />
          </div>

          <div className="flex flex-col gap-1.5">
            <PasswordField
              id="rg-pw2"
              label="Confirm password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter your password"
              autoComplete="new-password"
              tone={mismatches ? "mismatch" : matches ? "match" : "default"}
            />
            <PasswordMatchHint matches={matches} mismatches={mismatches} />
          </div>
        </fieldset>

        <TermsAcceptance checked={agreed} onChange={setAgreed} disabled={loading || googleBusy} />

        <Button type="submit" className="w-full" disabled={loading || googleBusy}>
          {loading ? "Creating account..." : "Create account"}
        </Button>

        <p className="text-center text-text-muted text-[13px] m-0">
          Already have an account?{" "}
          <button
            type="button"
            onClick={() => navigate("/login")}
            className="font-medium text-accent-blue hover:underline"
          >
            Login
          </button>
        </p>
      </form>
      </div>

      <AuthEmailSentModal
        open={modalOpen}
        email={email}
        variant="verify"
        onClose={() => navigate("/login")}
      />
      <LoadingOverlay show={loading} />
    </AuthLayout>
  );
}

export default Register;
