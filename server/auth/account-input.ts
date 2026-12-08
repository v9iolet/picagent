import { AuthError } from "../errors/auth.js";

export function accountNames(body: Record<string, unknown>) {
  const username = typeof body.username === "string" ? body.username.trim() : "";
  if (!/^[a-z0-9][a-z0-9_-]{2,31}$/i.test(username)) throw new AuthError("INVALID_AUTH_INPUT");
  if (body.displayName != null && typeof body.displayName !== "string") throw new AuthError("INVALID_AUTH_INPUT");
  const displayName = body.displayName?.trim() || null;
  if (displayName && [...displayName].length > 40) throw new AuthError("INVALID_AUTH_INPUT");
  return { username, displayName };
}
