import { apiFetch, API_BASE } from "./apiClient.js";

// Auth failures belong in the form, not apiFetch's expired-session redirect.
async function googleAuthRequest(path, data, signal) {
  const res = await fetch(`${API_BASE}/auth/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    signal,
  });
  if (!res.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Google sign-in is unavailable. Please try again.");
  }
  return res.json();
}

export function startGoogleSignIn(signal) {
  return googleAuthRequest("google/challenge", {}, signal);
}

export function googleSignIn(data) {
  return googleAuthRequest("google", data);
}

export async function register(data) {
  const res = await fetch(`${API_BASE}/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.json();
}

export async function login(data) {
  const res = await fetch(`${API_BASE}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    credentials: "include",
  });
  return res.json();
}

export async function refreshAccessToken() {
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    credentials: "include",
  });
  return res.json();
}

export async function logout() {
  const res = await fetch(`${API_BASE}/auth/logout`, {
    method: "POST",
    credentials: "include",
  });
  return res.json();
}

export async function getMe() {
  return apiFetch(`${API_BASE}/auth/me`);
}

export async function forgotPassword(data) {
  const res = await fetch(`${API_BASE}/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.json();
}

export async function resetPassword(data) {
  const res = await fetch(`${API_BASE}/auth/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.json();
}

export async function verifyEmail(token) {
  const res = await fetch(
    `${API_BASE}/auth/verify-email?token=${token}`,
  );
  return res.json();
}

export async function resendVerification(data) {
  const res = await fetch(`${API_BASE}/auth/resend-verification`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
  return res.json();
}
