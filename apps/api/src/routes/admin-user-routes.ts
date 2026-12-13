import { asRecord, ok } from "@picagent/core/api-response";
import { fail } from "@picagent/core/api-errors";
import type { AdminUsersService } from "@picagent/core/auth/admin-users";
import type { ReadMemoryUsage } from "@picagent/core/auth/types";
import type { RouteContext, Router } from "../http/router.js";

export function registerAdminUserRoutes(router: Router, service: AdminUsersService | undefined, usage: ReadMemoryUsage) {
  const base = "/api/admin/users";
  function handle(fn: (s: AdminUsersService, ctx: RouteContext) => Promise<unknown>, status = 200) {
    return async (ctx: RouteContext) => ({
      ...(service ? ok(await fn(service, ctx), status) : fail("UNAUTHORIZED", 401)),
      headers: { "cache-control": "no-store" },
    });
  }
  router.get(base, handle((s, ctx) => s.list(ctx.query, usage)));
  router.post(base, handle((s, ctx) => s.create(asRecord(ctx.body), usage), 201));
  for (const [method, action, suffix] of [
    ["DELETE", "delete", ""], ["PATCH", "status", "/status"],
    ["POST", "reset-password", "/reset-password"], ["POST", "revoke-sessions", "/revoke-sessions"],
  ] as const) {
    router.route(method, base + "/:userId" + suffix, handle((s, ctx) => s.mutate(action, ctx.params.userId, asRecord(ctx.body), usage)));
  }
}
