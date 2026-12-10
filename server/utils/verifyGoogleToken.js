import { OAuth2Client } from "google-auth-library";

const googleClient = new OAuth2Client();

export async function verifyGoogleToken(credential, nonce) {
  const clientId = process.env.GOOGLE_CLIENT_ID;

  if (!clientId) {
    throw new Error("Google sign-in is not configured");
  }

  if (typeof credential !== "string" || !credential.trim() || credential.length > 16384) {
    throw new Error("Google credential is required");
  }

  if (typeof nonce !== "string" || !/^[a-f0-9]{64}$/.test(nonce)) {
    throw new Error("Google sign-in has expired. Please try again.");
  }

  const ticket = await googleClient.verifyIdToken({
    idToken: credential,
    audience: clientId,
  });

  const payload = ticket.getPayload();

  if (
    !payload ||
    typeof payload.sub !== "string" ||
    !payload.sub ||
    typeof payload.email !== "string" ||
    !payload.email ||
    payload.email_verified !== true ||
    payload.nonce !== nonce
  ) {
    throw new Error("Invalid Google account information");
  }

  return payload;
}
