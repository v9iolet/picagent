import { AuthError } from "@picagent/core/errors/auth";
import { fail } from "@picagent/core/api-errors";
import { asRecord, ok, type AppResponse } from "@picagent/core/api-response";
import type { AuthService } from "@picagent/core/auth/auth-service";
import { authRequestMeta, type ConnectionMeta, type RequestHeaders, type TrustProxy } from "@picagent/core/auth/request-meta";

type AuthHandler = (
  service: AuthService | undefined,
  options: ConnectionMeta & { body?: unknown; headers?: RequestHeaders },
  trustProxy: TrustProxy,
) => Promise<AppResponse>;

const session: AuthHandler = async (service, { headers = {} }) => {
  if (!service) return ok({ authEnabled: false, authenticated: true, user: null });
  const snapshot = await service.authenticateHeaders(headers);
  return ok({
    authEnabled: true, authenticated: snapshot.authenticated, user: snapshot.user,
    ...(snapshot.authenticated ? { expiresAt: snapshot.expiresAt } : {}),
  });
};

const login: AuthHandler = async (service, options, trustProxy) => {
  if (!service) return fail("NOT_FOUND", 404);
  const { identifier, username, password, captchaId, captchaCode } = asRecord(options.body);
  const result = await service.login({
    identifier: typeof identifier === "string" ? identifier : undefined,
    username: typeof username === "string" ? username : undefined,
    password: typeof password === "string" ? password : undefined,
    captchaId: typeof captchaId === "string" ? captchaId : undefined,
    captchaCode: typeof captchaCode === "string" ? captchaCode : undefined,
    ...authRequestMeta(options.headers ?? {}, options, trustProxy),
  });
  if (!result.ok) return fail(result.code, result.status);
  return { ...ok({ authenticated: true, user: result.user, expiresAt: result.expiresAt }), headers: { "set-cookie": result.setCookie } };
};

const logout: AuthHandler = async (service, options, trustProxy) => {
  const response = ok({ ok: true });
  if (!service) return response;
  const headers = options.headers ?? {};
  const { isSecureRequest } = authRequestMeta(headers, options, trustProxy);
  const clearCookie = await service.logout(headers, isSecureRequest);
  return { ...response, headers: { "set-cookie": clearCookie } };
};

function accountRoute(
  handle: (service: AuthService, body: Record<string, unknown>, headers: RequestHeaders, meta: ReturnType<typeof authRequestMeta>) => Promise<AppResponse>,
): AuthHandler {
  return async (service, options, trustProxy) => {
    if (!service) return fail("NOT_FOUND", 404);
    const headers = options.headers ?? {};
    try {
      return await handle(service, asRecord(options.body), headers, authRequestMeta(headers, options, trustProxy));
    } catch (error) {
      if (error instanceof AuthError) return fail(error.code, error.status, undefined, { details: error.details });
      throw error;
    }
  };
}

const protectedRoutes = new Map<string, AuthHandler>([
  ["POST /api/auth/email/bind", accountRoute(async (service, body, headers) => ok(await service.bindEmail(body, headers)))],
  ["POST /api/auth/password/change", accountRoute(async (service, body, headers) => ok(await service.changePassword(body, headers)))],
]);

export function protectedAuthRoute(method: string, pathname: string) {
  return protectedRoutes.get(`${method.toUpperCase()} ${pathname}`);
}

const publicRoutes = new Map<string, AuthHandler>([
  ["GET /api/auth/session", session],
  ["GET /api/auth/captcha", async (service) => service ? ok(await service.createCaptcha()) : fail("NOT_FOUND", 404)],
  ["POST /api/auth/login", login],
  ["POST /api/auth/email/send-code", accountRoute(async (service, body, headers, meta) => ok(await service.sendCode(body, headers, meta.ipAddress)))],
  ["POST /api/auth/password/reset", accountRoute(async (service, body) => ok(await service.resetPassword(body)))],
  ["POST /api/auth/register", accountRoute(async (service, body, _headers, meta) => {
    const result = await service.register(body, meta);
    return { ...ok({ authenticated: true, user: result.user, expiresAt: result.expiresAt }, 201), headers: { "set-cookie": result.setCookie } };
  })],
  ["POST /api/auth/logout", logout],
]);

export function isAuthPathname(pathname: string): boolean {
  return /^\/api\/auth(?:\/|$)/i.test(pathname);
}

export function publicAuthRoute(method: string, pathname: string) {
  return publicRoutes.get(`${method.toUpperCase()} ${pathname}`);
}
