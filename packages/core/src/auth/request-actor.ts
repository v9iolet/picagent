import { AsyncLocalStorage } from "node:async_hooks";
import type { AuthUser } from "@picagent/shared/auth";
import { AuthError } from "../errors/auth.js";
import type { AuthService } from "./auth-service.js";
import type { RequestHeaders } from "./request-meta.js";

export type RequestActor =
  | Readonly<{ kind: "guest" }>
  | Readonly<{ kind: "offline_test" }>
  | Readonly<{ kind: "user"; userId: string; username: string; role: AuthUser["role"]; sessionId: string }>;

const actors = new AsyncLocalStorage<RequestActor>();
const guest = Object.freeze({ kind: "guest" } as const);

export async function resolveRequestActor(service: AuthService, headers: RequestHeaders): Promise<RequestActor> {
  const session = await service.authenticateHeaders(headers);
  if (!session.authenticated) return guest;
  const { id: userId, username, role } = session.user;
  return { kind: "user", userId, username, role, sessionId: session.sessionId };
}

export function runWithRequestActor<T>(actor: RequestActor, run: () => T): T {
  return actors.run(Object.freeze({ ...actor }), run);
}

// Resumed jobs have a persisted owner but no browser session or administrative privileges.
export function runWithOwnerUserId<T>(ownerUserId: string, run: () => T): T {
  if (!ownerUserId.trim()) throw new Error("后台任务缺少所属用户");
  return runWithRequestActor({ kind: "user", userId: ownerUserId, username: "", role: "user", sessionId: "" }, run);
}

export function isGuestRequest() { return actors.getStore()?.kind === "guest"; }

export function getCurrentActor(): RequestActor {
  return actors.getStore() ?? guest;
}

export function requireAuthenticatedActor() {
  const actor = getCurrentActor();
  if (actor.kind === "guest") throw new AuthError("UNAUTHORIZED", 401);
  return actor;
}

export function requireAdminActor() {
  const actor = requireAuthenticatedActor();
  if (actor.kind === "user" && actor.role !== "admin") throw new AuthError("FORBIDDEN", 403);
  return actor;
}

export function isRegularUser(): boolean {
  const actor = getCurrentActor();
  return actor.kind === "user" && actor.role === "user";
}

// Only the server entry point enables this. Standalone repository fixtures can run offline.
let requireWorkspaceContext = false;
export function enforceWorkspaceContext(enabled = true) { requireWorkspaceContext = enabled; }

export function isWorkspaceContextEnforced() { return requireWorkspaceContext; }

export function runAsWorkspaceOwner<T>(job: () => T): T {
  const owner = workspaceOwnerId();
  return owner ? runWithOwnerUserId(owner, job) : job();
}

export function workspaceOwnerId(): string | null {
  const actor = actors.getStore();
  if (!actor && requireWorkspaceContext) throw new Error("后台任务缺少所属用户");
  if (!actor || actor.kind === "offline_test") return null;
  if (actor.kind === "guest") throw new AuthError("UNAUTHORIZED", 401);
  return actor.userId;
}
