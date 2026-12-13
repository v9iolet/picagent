import { accountNamesSchema } from "@picagent/shared/auth-schemas";
import { AuthError } from "../errors/auth.js";

export function accountNames(body: Record<string, unknown>) {
  const result = accountNamesSchema.safeParse(body);
  if (!result.success) throw new AuthError("INVALID_AUTH_INPUT");
  return { username: result.data.username, displayName: result.data.displayName || null };
}
