import { authErrorMessages } from "@picagent/shared/auth-errors";
export { authErrorMessages };

export class AuthError extends Error {
  constructor(readonly code: keyof typeof authErrorMessages, readonly status = 400, readonly details?: Record<string, unknown>) {
    super(authErrorMessages[code]);
  }
}
