// CORS controls reading responses; this also rejects cross-site writes.
export function googleAuthOrigin(req, res, next) {
  let origin;
  try {
    origin = new URL(process.env.CLIENT_URL).origin;
  } catch {
    return res.status(503).json({ message: "Google sign-in is not configured" });
  }

  if (req.get("origin") !== origin) {
    return res.status(403).json({ message: "Google sign-in must start from CastWise" });
  }
  if (!req.is("application/json")) {
    return res.status(415).json({ message: "Send Google sign-in as JSON" });
  }
  res.set("Cache-Control", "no-store");
  next();
}
