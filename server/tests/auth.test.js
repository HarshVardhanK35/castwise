import { test, mock } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import cookieParser from "cookie-parser";
import jwt from "jsonwebtoken";
import { OAuth2Client } from "google-auth-library";
import User from "../models/User.js";
import GoogleAuthChallenge from "../models/GoogleAuthChallenge.js";
import { createGoogleAuthHandlers } from "../controllers/googleAuthController.js";
import { googleAuthOrigin } from "../middleware/googleAuthOrigin.js";
import { verifyGoogleToken } from "../utils/verifyGoogleToken.js";
import { sendAuthSession } from "../utils/sendAuthSession.js";
import { emailLookup } from "../utils/emailLookup.js";
import { prepareAuthIndexes } from "../config/authIndexes.js";

// No .env loading, live database, Google calls, email or app startup in tests.
process.env.CLIENT_URL = "https://castwise.example";
process.env.GOOGLE_CLIENT_ID = "test-client.apps.googleusercontent.com";
process.env.JWT_SECRET = "isolated-access-test-secret";
process.env.REFRESH_TOKEN_SECRET = "isolated-refresh-test-secret";
const sentEmails = [];
mock.module("../utils/sendEmail.js", {
  namedExports: { sendEmail: async (email) => { sentEmails.push(email); } },
});
const auth = await import("../controllers/authController.js");
const { default: authRoutes } = await import("../routes/authRoutes.js");

function response() {
  return {
    statusCode: 200, cookies: {}, cleared: [],
    status(value) { this.statusCode = value; return this; },
    json(value) { this.body = value; return this; },
    cookie(name, value, options) { this.cookies[name] = { value, options }; return this; },
    clearCookie(name) { this.cleared.push(name); return this; },
  };
}
const query = (value) => ({ select: async () => value });

function fixture(overrides = {}) {
  const records = [];
  const nonces = new Map();
  let sessions = 0;
  let checks = 0;
  let emails = 0;
  const identity = { sub: "google-123", email: "harsha@gmail.com", given_name: "Harsha", family_name: "Kasa", email_verified: true };
  const users = {
    findOne(filter) {
      return query(records.find((user) => filter.googleId
        ? user.googleId === filter.googleId
        : filter.email.test(user.email)) ?? null);
    },
    async create(fields) {
      if (records.some((user) => user.email === fields.email || user.googleId === fields.googleId)) {
        throw Object.assign(new Error("duplicate"), { code: 11000 });
      }
      const user = { _id: "new-user", ...fields };
      records.push(user);
      return user;
    },
    findOneAndUpdate(filter, update) {
      const user = records.find((record) => record._id === filter._id && record.password === filter.password &&
        (!record.googleId || record.googleId === filter.$or[1].googleId));
      if (user) {
        Object.assign(user, update.$set);
        for (const key of Object.keys(update.$unset ?? {})) delete user[key];
      }
      return query(user ?? null);
    },
  };
  const challenges = {
    async create(value) { nonces.set(value._id, value); },
    async exists(filter) {
      return nonces.get(filter._id)?.expiresAt > filter.expiresAt.$gt;
    },
    async findOneAndDelete(filter) {
      const found = nonces.get(filter._id);
      if (!found || found.expiresAt <= filter.expiresAt.$gt) return null;
      nonces.delete(filter._id);
      return found;
    },
  };
  const handlers = createGoogleAuthHandlers({
    users, challenges,
    verify: async () => identity,
    username: async () => "harsha1234",
    checkPassword: async (user, password, res) => {
      checks++;
      if (password === "Correct123") return true;
      res.status(401).json({ message: "Invalid credentials" });
      return false;
    },
    sendVerificationEmail: async () => { emails++; },
    session(res, user) {
      sessions++;
      return res.json({ user: { id: user._id, role: user.role } });
    },
    ...overrides,
  });
  async function start() {
    const res = response();
    await handlers.challenge({}, res);
    return res;
  }
  async function submit(nonce, body = {}) {
    const res = response();
    await handlers.google({ cookies: { castwiseGoogleNonce: nonce }, body: { credential: "credential", ...body } }, res);
    return res;
  }
  return { handlers, users, challenges, records, nonces, identity, start, submit,
    get sessions() { return sessions; }, get checks() { return checks; }, get emails() { return emails; } };
}

test("User schema requires a password or Google identity, with hidden sparse unique provider", async () => {
  const user = new User({ firstName: "Harsha", email: " HARSHa@GMAIL.COM " });
  await assert.rejects(user.validate(), (err) => !!err.errors.password);
  user.googleId = "google-123";
  await user.validate();
  assert.equal(user.email, "harsha@gmail.com");
  assert.equal(await user.comparePassword("Password123"), false);
  assert.equal(User.schema.path("googleId").options.select, false);
  assert.ok(User.schema.indexes().some(([key, options]) => key.googleId === 1 && options.unique && options.sparse));
  assert.ok(!User.schema.indexes().some(([key, options]) => key.verificationTokenExpiry && options.expireAfterSeconds !== undefined));
});

test("ordinary selected-field saves do not demand a hidden Google ID/password", async () => {
  const user = User.hydrate({ _id: "507f1f77bcf86cd799439011", firstName: "Harsha", email: "harsha@gmail.com" }, { password: 0, googleId: 0 });
  user.emailVerified = true;
  await user.validate();
});

test("Google challenge cookie is httpOnly, short-lived, no secret/client ID token", async () => {
  const f = fixture(); const res = await f.start();
  assert.match(res.body.nonce, /^[a-f0-9]{64}$/);
  assert.equal(res.body.clientId, process.env.GOOGLE_CLIENT_ID);
  assert.equal(res.cookies.castwiseGoogleNonce.options.httpOnly, true);
  assert.equal(res.cookies.castwiseGoogleNonce.options.sameSite, "strict");
  assert.equal(res.cookies.castwiseGoogleNonce.options.maxAge, 600000);
  assert.equal(f.nonces.size, 1);
});

test("missing and expired challenges cannot sign in", async () => {
  const f = fixture();
  assert.equal((await f.submit(undefined)).statusCode, 400);
  const res = await f.start();
  for (const value of f.nonces.values()) value.expiresAt = new Date(0);
  assert.equal((await f.submit(res.body.nonce)).statusCode, 400);
  assert.equal(f.sessions, 0);
});

test("new Google account requires literal Terms acceptance before creation", async () => {
  const f = fixture(); const start = await f.start();
  for (const termsAccepted of [undefined, false, "true", 1]) {
    const res = await f.submit(start.body.nonce, { termsAccepted });
    assert.equal(res.body.code, "GOOGLE_TERMS_REQUIRED");
  }
  assert.equal(f.records.length, 0);
  assert.equal(f.nonces.size, 1);
});

test("Google signup uses verified identity, defaults user role and records Terms", async () => {
  const f = fixture(); const start = await f.start();
  const res = await f.submit(start.body.nonce, { termsAccepted: true, email: "attacker@example.com", googleId: "fake", role: "admin" });
  assert.equal(res.statusCode, 200);
  const user = f.records[0];
  assert.equal(user.email, "harsha@gmail.com");
  assert.equal(user.googleId, "google-123");
  assert.equal(user.role, "user");
  assert.equal(user.password, undefined);
  assert.equal(user.emailVerified, true);
  assert.ok(user.termsAcceptedAt instanceof Date);
  assert.ok(res.cleared.includes("castwiseGoogleNonce"));
});

test("returning provider identity preserves role and data despite changed Google email", async () => {
  const f = fixture();
  f.records.push({ _id: "old-user", googleId: "google-123", email: "old@gmail.com", role: "admin", emailVerified: true });
  const start = await f.start(); const res = await f.submit(start.body.nonce);
  assert.deepEqual(res.body.user, { id: "old-user", role: "admin" });
  assert.equal(f.records.length, 1);
  assert.equal(f.checks, 0);
});

test("matching email never auto-links, even with Terms accepted", async () => {
  const f = fixture();
  f.records.push({ _id: "old-user", email: "Harsha@Gmail.com", password: "hash", emailVerified: true });
  const start = await f.start();
  const res = await f.submit(start.body.nonce, { termsAccepted: true });
  assert.equal(res.body.code, "GOOGLE_LINK_REQUIRED");
  assert.equal(f.sessions, 0);
  assert.equal(f.records[0].googleId, undefined);
});

test("wrong linking password cannot link; correct password links original account", async () => {
  const f = fixture();
  f.records.push({ _id: "old-user", email: "harsha@gmail.com", password: "hash", role: "admin", emailVerified: false, verificationToken: "old", verificationTokenExpiry: new Date() });
  const start = await f.start();
  assert.equal((await f.submit(start.body.nonce, { password: "wrong" })).statusCode, 401);
  assert.equal(f.records[0].googleId, undefined);
  const res = await f.submit(start.body.nonce, { password: "Correct123" });
  assert.equal(res.body.user.id, "old-user");
  assert.equal(res.body.user.role, "admin");
  assert.equal(f.records.length, 1);
  assert.equal(f.records[0].googleId, "google-123");
  assert.equal(f.records[0].verificationTokenExpiry, undefined);
});

test("different linked Google identity cannot be overwritten", async () => {
  const f = fixture();
  f.records.push({ _id: "old-user", email: "harsha@gmail.com", googleId: "another-provider", password: "hash" });
  const start = await f.start();
  assert.equal((await f.submit(start.body.nonce, { password: "Correct123" })).statusCode, 409);
  assert.equal(f.records[0].googleId, "another-provider");
  assert.equal(f.checks, 0);
});

test("concurrent/replayed nonce produces only one successful callback", async () => {
  const f = fixture(); const start = await f.start();
  const results = await Promise.all([f.submit(start.body.nonce, { termsAccepted: true }), f.submit(start.body.nonce, { termsAccepted: true })]);
  assert.equal(results.filter((res) => res.statusCode === 200).length, 1);
  assert.equal(f.records.length, 1);
  assert.equal((await f.submit(start.body.nonce)).statusCode, 400);
});

test("third-party Google email still requires CastWise email verification", async () => {
  const f = fixture(); f.identity.email = "harsha@example.org";
  const start = await f.start();
  const res = await f.submit(start.body.nonce, { termsAccepted: true });
  assert.equal(res.body.code, "GOOGLE_VERIFICATION_REQUIRED");
  assert.equal(f.emails, 1);
  assert.equal(f.sessions, 0);
  assert.equal(f.records[0].emailVerified, false);
});

test("verified Workspace email can create a verified Google account", async () => {
  const f = fixture(); f.identity.email = "harsha@example.org"; f.identity.hd = "example.org";
  const start = await f.start();
  assert.equal((await f.submit(start.body.nonce, { termsAccepted: true })).statusCode, 200);
  assert.equal(f.emails, 0);
});

test("long/missing Google names request profile input without truncation or creation", async () => {
  const f = fixture(); f.identity.given_name = "A".repeat(21);
  const start = await f.start();
  assert.equal((await f.submit(start.body.nonce, { termsAccepted: true })).body.code, "GOOGLE_PROFILE_REQUIRED");
  assert.equal(f.records.length, 0);
  assert.equal((await f.submit(start.body.nonce, { termsAccepted: true, firstName: "Harsha" })).statusCode, 200);
});

test("invalid identity cannot create account or consume challenge", async () => {
  const f = fixture({ verify: async () => { throw new Error("token secret must not leak"); } });
  const start = await f.start(); const res = await f.submit(start.body.nonce, { termsAccepted: true });
  assert.equal(res.statusCode, 401);
  assert.ok(!res.body.message.includes("secret"));
  assert.equal(f.records.length, 0);
});

test("duplicate account creation fails safely without session", async () => {
  const f = fixture({ users: { findOne: () => query(null), create: async () => { throw Object.assign(new Error(), { code: 11000 }); } } });
  const start = await f.start();
  assert.equal((await f.submit(start.body.nonce, { termsAccepted: true })).statusCode, 409);
  assert.equal(f.sessions, 0);
});

test("email lookup is literal, anchored and case insensitive", () => {
  assert.ok(emailLookup("Harsha+dev@gmail.com").email.test("harsha+DEV@gmail.com"));
  assert.ok(!emailLookup("Harsha+dev@gmail.com").email.test("harshadev@gmailXcom"));
  assert.ok(!emailLookup(".*@gmail.com").email.test("victim@gmail.com"));
});

test("session keeps existing JWT durations, roles, cookie and safe response shape", () => {
  const res = response();
  sendAuthSession(res, { _id: "user123", firstName: "Harsha", lastName: "Kasa", role: "user", emailVerified: true, googleId: "hidden", password: "hidden" });
  const access = jwt.verify(res.body.token, process.env.JWT_SECRET);
  const refresh = jwt.verify(res.cookies.refreshToken.value, process.env.REFRESH_TOKEN_SECRET);
  assert.equal(access.exp - access.iat, 1800);
  assert.equal(refresh.exp - refresh.iat, 86400);
  assert.equal(access.id, "user123");
  assert.equal(res.cookies.refreshToken.options.httpOnly, true);
  assert.equal(res.cookies.refreshToken.options.sameSite, "strict");
  assert.equal(res.body.user.googleId, undefined);
  assert.equal(res.body.user.password, undefined);
});

test("real Google library validates local signed fixtures: signature, audience, issuer, expiry, nonce", async (t) => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  t.mock.method(OAuth2Client.prototype, "getFederatedSignonCertsAsync", async () => ({ certs: { fixture: publicKey.export({ type: "spki", format: "pem" }) } }));
  const nonce = "a".repeat(64);
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: "google-fixture", email: "harsha@gmail.com", email_verified: true, nonce, iat: now, exp: now + 3600, aud: process.env.GOOGLE_CLIENT_ID, iss: "https://accounts.google.com" };
  const sign = (changes = {}, key = privateKey) => jwt.sign({ ...payload, ...changes }, key, { algorithm: "RS256", keyid: "fixture" });
  assert.equal((await verifyGoogleToken(sign(), nonce)).sub, "google-fixture");
  for (const changes of [{ aud: "other-client" }, { iss: "https://attacker.example" }, { iat: now - 7200, exp: now - 3600 }, { nonce: "b".repeat(64) }, { email_verified: false }, { sub: "" }]) {
    await assert.rejects(verifyGoogleToken(sign(changes), nonce));
  }
  const wrongKey = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  await assert.rejects(verifyGoogleToken(sign({}, wrongKey), nonce));
  await assert.rejects(verifyGoogleToken("not-a-token", nonce));
});

test("password login and Google linking share lockout checks; Google-only has no failed attempts", async (t) => {
  const user = { _id: "old", email: "harsha@gmail.com", password: "hash", failedLoginAttempts: 4, comparePassword: async () => false };
  const changes = [];
  t.mock.method(User, "findOneAndUpdate", (filter, update) => { changes.push(update); return query({ failedLoginAttempts: 5 }); });
  t.mock.method(User, "updateOne", async (filter, update) => { changes.push(update); });
  const res = response();
  assert.equal(await auth.checkPasswordForLogin(user, "wrong", res), false);
  assert.equal(res.statusCode, 423);
  assert.equal(changes[0].$inc.failedLoginAttempts, 1);
  assert.ok(changes[1].$set.resetPasswordToken);
  assert.equal(sentEmails.length, 1);
  const noPassword = response();
  assert.equal(await auth.checkPasswordForLogin({ ...user, password: undefined }, "wrong", noPassword), false);
  assert.equal(changes.length, 2);
  const locked = response();
  assert.equal(await auth.checkPasswordForLogin({ ...user, failedLoginAttempts: 5 }, "correct", locked), false);
  assert.equal(locked.statusCode, 423);
});

test("traditional signup cannot duplicate an existing Google email", async (t) => {
  t.mock.method(User, "exists", async (filter) => {
    assert.ok(filter.email.test("harsha@gmail.com")); return { _id: "existing-google" };
  });
  t.mock.method(User, "create", () => { assert.fail("must not create a duplicate account"); });
  const res = response();
  await auth.register({ body: { firstName: "Harsha", email: "HARSHa@gmail.com", password: "Password123" } }, res);
  assert.equal(res.statusCode, 409);
});

test("Google-only password recovery directs to Google without creating reset token", async (t) => {
  t.mock.method(User, "findOne", () => query({ email: "harsha@gmail.com", googleId: "google-123" }));
  const res = response();
  await auth.forgotPassword({ body: { email: "harsha@gmail.com" } }, res);
  assert.equal(res.statusCode, 400);
  assert.match(res.body.message, /Google/);
});

test("successful existing password login reuses shared session format", async (t) => {
  t.mock.method(User, "findOne", () => query({ _id: "old", email: "harsha@gmail.com", firstName: "Harsha", role: "user", password: "hash", emailVerified: true, comparePassword: async () => true }));
  t.mock.method(User, "updateOne", async () => ({ modifiedCount: 1 }));
  const res = response();
  await auth.login({ body: { email: "HARSHa@gmail.com", password: "Password123" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(jwt.verify(res.body.token, process.env.JWT_SECRET).id, "old");
});

test("startup removes only the dangerous legacy User TTL and installs provider/challenge indexes", async (t) => {
  const dropped = []; const created = [];
  t.mock.method(User.collection, "indexes", async () => [
    { name: "verificationTokenExpiry_1", key: { verificationTokenExpiry: 1 }, expireAfterSeconds: 0 },
    { name: "email_1", key: { email: 1 }, unique: true },
  ]);
  t.mock.method(User.collection, "dropIndex", async (name) => { dropped.push(name); });
  t.mock.method(User.collection, "createIndex", async (key, options) => { created.push([key, options]); });
  t.mock.method(GoogleAuthChallenge, "createIndexes", async () => { created.push("challenge"); });
  await prepareAuthIndexes();
  assert.deepEqual(dropped, ["verificationTokenExpiry_1"]);
  assert.deepEqual(created[0], [{ googleId: 1 }, { unique: true, sparse: true }]);
  assert.equal(created[1], "challenge");
});

test("HTTP routes reject foreign/missing origins and form posts; challenge is cookie-bound", async () => {
  const f = fixture();
  const app = express(); app.use(express.json()); app.use(cookieParser());
  app.post("/auth/google/challenge", googleAuthOrigin, f.handlers.challenge);
  app.post("/auth/google", googleAuthOrigin, f.handlers.google);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const origin of ["https://attacker.example", "null", ""]) {
      const res = await fetch(`${base}/auth/google/challenge`, { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: "{}" });
      assert.equal(res.status, 403);
    }
    const form = await fetch(`${base}/auth/google/challenge`, { method: "POST", headers: { Origin: process.env.CLIENT_URL, "Content-Type": "application/x-www-form-urlencoded" }, body: "x=y" });
    assert.equal(form.status, 415);
    const start = await fetch(`${base}/auth/google/challenge`, { method: "POST", headers: { Origin: process.env.CLIENT_URL, "Content-Type": "application/json" }, body: "{}" });
    const data = await start.json();
    assert.equal(start.headers.get("cache-control"), "no-store");
    const cookie = start.headers.get("set-cookie").split(";")[0];
    assert.match(cookie, /castwiseGoogleNonce=/);
    const res = await fetch(`${base}/auth/google`, { method: "POST", headers: { Origin: process.env.CLIENT_URL, "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify({ credential: "credential", termsAccepted: true }) });
    assert.equal(res.status, 200);
    assert.equal(data.nonce.length, 64);
    assert.equal(f.records.length, 1);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("production auth router handles a signed Google callback and enforces rate limits", async (t) => {
  const f = fixture();
  t.mock.method(User, "findOne", f.users.findOne);
  t.mock.method(User, "create", f.users.create);
  t.mock.method(User, "exists", async () => false);
  for (const method of ["create", "exists", "findOneAndDelete"]) {
    t.mock.method(GoogleAuthChallenge, method, f.challenges[method]);
  }
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  t.mock.method(OAuth2Client.prototype, "getFederatedSignonCertsAsync", async () => ({ certs: { fixture: publicKey.export({ type: "spki", format: "pem" }) } }));
  const app = express(); app.use(express.json()); app.use(cookieParser()); app.use("/auth", authRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/auth`;
  const headers = { Origin: process.env.CLIENT_URL, "Content-Type": "application/json" };
  try {
    const start = await fetch(`${base}/google/challenge`, { method: "POST", headers, body: "{}" });
    assert.equal(start.status, 200);
    const { nonce } = await start.json();
    const now = Math.floor(Date.now() / 1000);
    const credential = jwt.sign({ ...f.identity, nonce, iat: now, exp: now + 3600, aud: process.env.GOOGLE_CLIENT_ID, iss: "https://accounts.google.com" }, privateKey, { algorithm: "RS256", keyid: "fixture" });
    const callback = await fetch(`${base}/google`, { method: "POST", headers: { ...headers, Cookie: start.headers.get("set-cookie").split(";")[0] }, body: JSON.stringify({ credential, termsAccepted: true }) });
    assert.equal(callback.status, 200);
    const data = await callback.json();
    assert.equal(jwt.verify(data.token, process.env.JWT_SECRET).id, "new-user");
    assert.ok(callback.headers.getSetCookie().some((cookie) => cookie.startsWith("refreshToken=") && cookie.includes("HttpOnly")));
    assert.equal(data.user.role, "user");
    assert.equal(data.user.googleId, undefined);
    let last;
    for (let i = 0; i < 10; i++) {
      last = await fetch(`${base}/google`, { method: "POST", headers, body: "{}" });
      await last.arrayBuffer();
    }
    assert.equal(last.status, 429);
    for (let i = 0; i < 30; i++) {
      last = await fetch(`${base}/google/challenge`, { method: "POST", headers, body: "{}" });
      await last.arrayBuffer();
    }
    assert.equal(last.status, 429);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});
