// Handle legacy mixed-case addresses without interpreting input as regex syntax.
export function emailLookup(email) {
  return { email: new RegExp(`^${email.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") };
}
