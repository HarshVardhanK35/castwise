import crypto from "node:crypto";
import User from "../models/User.js";
import GoogleAuthChallenge from "../models/GoogleAuthChallenge.js";
import { verifyGoogleToken } from "../utils/verifyGoogleToken.js";
import { sendAuthSession } from "../utils/sendAuthSession.js";
import { generateUsername } from "../utils/username.js";
import { LIMITS, validationMessage } from "../utils/fieldLimits.js";
import { emailLookup } from "../utils/emailLookup.js";

const COOKIE = "castwiseGoogleNonce";
const TEN_MINUTES = 10 * 60 * 1000;
const digest = (nonce) => crypto.createHash("sha256").update(nonce).digest("hex");
const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/",
});

// Dependencies allow isolated tests without Google, email or a live database.
export function createGoogleAuthHandlers({
  checkPassword,
  sendVerificationEmail,
  users = User,
  challenges = GoogleAuthChallenge,
  verify = verifyGoogleToken,
  session = sendAuthSession,
  username = generateUsername,
}) {
  async function challenge(req, res) {
    try {
      if (!process.env.GOOGLE_CLIENT_ID) {
        return res.status(503).json({ message: "Google sign-in is not configured" });
      }
      const nonce = crypto.randomBytes(32).toString("hex");
      await challenges.create({
        _id: digest(nonce),
        expiresAt: new Date(Date.now() + TEN_MINUTES),
      });
      res.cookie(COOKIE, nonce, { ...cookieOptions(), maxAge: TEN_MINUTES });
      return res.json({ nonce, clientId: process.env.GOOGLE_CLIENT_ID });
    } catch {
      return res.status(503).json({ message: "Unable to start Google sign-in. Please try again." });
    }
  }

  async function google(req, res) {
    const nonce = req.cookies?.[COOKIE];
    if (typeof nonce !== "string" || !/^[a-f0-9]{64}$/.test(nonce)) {
      return res.status(400).json({ code: "GOOGLE_RESTART_REQUIRED", message: "Start Google sign-in again." });
    }
    try {
      if (!process.env.GOOGLE_CLIENT_ID) {
        return res.status(503).json({ message: "Google sign-in is not configured" });
      }
      const challengeQuery = { _id: digest(nonce), expiresAt: { $gt: new Date() } };
      if (!(await challenges.exists(challengeQuery))) {
        return res.status(400).json({ code: "GOOGLE_RESTART_REQUIRED", message: "Google sign-in has expired. Please try again." });
      }

      let identity;
      try {
        identity = await verify(req.body?.credential, nonce);
      } catch {
        return res.status(401).json({ message: "Could not verify your Google account. Please try again." });
      }

      const email = identity.email.trim().toLowerCase();
      let user = await users.findOne({ googleId: identity.sub }).select("+googleId");
      let linking = false;
      if (!user) {
        user = await users.findOne(emailLookup(email)).select("+googleId +password +failedLoginAttempts");
        if (user) {
          if (user.googleId && user.googleId !== identity.sub) {
            return res.status(409).json({ message: "This account is already linked to a different Google account." });
          }
          if (typeof req.body?.password !== "string" || !req.body.password) {
          return res.status(409).json({ code: "GOOGLE_LINK_REQUIRED", email, message: "Enter your existing CastWise password to link Google to your account." });
          }
          if (!(await checkPassword(user, req.body.password, res))) return;
          linking = true;
        }
      }

      const isNew = !user;
      let firstName;
      let lastName;
      if (isNew) {
        if (req.body?.termsAccepted !== true) {
          return res.status(400).json({
            code: "GOOGLE_TERMS_REQUIRED",
            email,
            profile: { firstName: identity.given_name ?? "", lastName: identity.family_name ?? "" },
            message: "Accept the Terms of Use, Acceptable Use rules and Privacy Policy to create an account.",
          });
        }
        firstName = req.body.firstName ?? identity.given_name ?? "";
        lastName = req.body.lastName ?? identity.family_name ?? "";
        if (
          typeof firstName !== "string" || !firstName.trim() || firstName.trim().length > LIMITS.firstName ||
          typeof lastName !== "string" || lastName.trim().length > LIMITS.lastName
        ) {
          return res.status(400).json({
            code: "GOOGLE_PROFILE_REQUIRED",
            message: `Enter a first name and optional last name, each up to ${LIMITS.firstName} characters.`,
          });
        }
        firstName = firstName.trim();
        lastName = lastName.trim();
      }

      // Atomic consumption prevents concurrent callbacks from using one nonce.
      if (!(await challenges.findOneAndDelete({ ...challengeQuery, expiresAt: { $gt: new Date() } }))) {
        return res.status(400).json({ code: "GOOGLE_RESTART_REQUIRED", message: "Start Google sign-in again." });
      }
      res.clearCookie(COOKIE, cookieOptions());

      const authoritativeEmail = email.endsWith("@gmail.com") ||
        (typeof identity.hd === "string" && !!identity.hd);
      if (isNew) {
        user = await users.create({
          firstName,
          lastName,
          email,
          username: await username(firstName, lastName),
          googleId: identity.sub,
          emailVerified: authoritativeEmail,
          termsAcceptedAt: new Date(),
          role: "user",
        });
      } else if (linking) {
        // A concurrent link cannot overwrite a different provider identity.
        user = await users.findOneAndUpdate({
          _id: user._id,
          email: user.email,
          password: user.password,
          $or: [{ googleId: { $exists: false } }, { googleId: identity.sub }],
        }, {
          $set: {
            googleId: identity.sub,
            failedLoginAttempts: 0,
            ...(authoritativeEmail ? { emailVerified: true } : {}),
          },
          ...(authoritativeEmail ? { $unset: { verificationToken: 1, verificationTokenExpiry: 1 } } : {}),
        }, { new: true, runValidators: true }).select("+googleId");
        if (!user) {
          return res.status(409).json({ message: "Account changed during linking. Please try again." });
        }
      }

      if (!user.emailVerified) {
        if (isNew) {
          try {
            await sendVerificationEmail(user);
          } catch {
            return res.status(503).json({ code: "GOOGLE_VERIFICATION_REQUIRED", email, message: "Account created. Use Resend verification to verify your email before signing in." });
          }
        }
        return res.status(403).json({ code: "GOOGLE_VERIFICATION_REQUIRED", email: user.email, message: "Please verify your email before signing in. You can use Resend verification." });
      }
      return session(res, user);
    } catch (err) {
      if (err.code === 11000) {
        return res.status(409).json({ code: "GOOGLE_RESTART_REQUIRED", message: "An account already exists or changed during sign-up. Please try signing in again." });
      }
      if (err.name === "ValidationError") {
        return res.status(400).json({ message: validationMessage(err) });
      }
      return res.status(503).json({ message: "Google sign-in is temporarily unavailable. Please try again." });
    }
  }

  return { challenge, google };
}
