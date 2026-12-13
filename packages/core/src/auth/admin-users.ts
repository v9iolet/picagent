import { randomInt } from "node:crypto";
import { AuthError } from "../errors/auth.js";
import { normalizeUuid, parsePagination } from "../http/validators.js";
import { accountNames } from "./account-input.js";
import { normalizedEmail, validPassword } from "./email-code.js";
import { hashPassword } from "./password.js";
import { requireAdminActor } from "./request-actor.js";
import type { AuthRepository, ReadMemoryUsage, UserListQuery } from "./types.js";

const defaultQuery: UserListQuery = { page: 1, pageSize: 20, query: "", role: "all", status: "regular" };

function temporaryPassword() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    const value = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join("");
    if (/[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value)) return value;
  }
}

function adminActor() {
  const actor = requireAdminActor();
  if (actor.kind !== "user") throw new AuthError("UNAUTHORIZED", 401);
  return actor;
}

export class AdminUsersService {
  constructor(private repo: AuthRepository, private now: () => Date) {}

  list(params: URLSearchParams, usage: ReadMemoryUsage) {
    adminActor();
    const role = params.get("role") ?? "all";
    const status = params.get("status") ?? "regular";
    const pagination = parsePagination(params, { mode: "page", defaultLimit: 20 });
    if ((role !== "all" && role !== "user" && role !== "admin") ||
        (status !== "regular" && status !== "all" && status !== "active" && status !== "disabled" && status !== "deleted") ||
        !pagination) throw new AuthError("INVALID_AUTH_INPUT");
    const { limit: pageSize, offset } = pagination;
    const page = 1 + offset / pageSize;
    return this.repo.listAdminUsers({ query: params.get("query")?.trim() ?? "", role, status, page, pageSize }, this.now(), usage);
  }

  private async summary(tx: AuthRepository, id: string, now: Date, usage: ReadMemoryUsage) {
    const result = await tx.listAdminUsers({ ...defaultQuery, status: "all", id }, now, usage);
    return result.items[0];
  }

  create(body: Record<string, unknown>, usage: ReadMemoryUsage) {
    const actor = adminActor();
    const { username, displayName } = accountNames(body);
    const role = body.role === undefined ? "user" : body.role;
    if (role !== "admin" && role !== "user") throw new AuthError("INVALID_AUTH_INPUT");
    const email = body.email == null || (typeof body.email === "string" && !body.email.trim()) ? null : normalizedEmail(body.email);
    const hash = hashPassword(validPassword(body.password));
    return this.repo.transaction(async tx => {
      const now = this.now();
      if (!await tx.hasActiveAdminSession(actor.userId, actor.sessionId, now)) throw new AuthError("UNAUTHORIZED", 401);
      const user = await tx.createUser(username, displayName, email, hash, now, role);
      return this.summary(tx, user.id, now, usage);
    });
  }

  mutate(action: "delete" | "status" | "reset-password" | "revoke-sessions", userId: string, body: Record<string, unknown>, usage: ReadMemoryUsage) {
    const actor = adminActor();
    const id = normalizeUuid(userId);
    if (!id) throw new AuthError("USER_NOT_FOUND", 404);
    const destructive = action === "delete" || (action === "status" && body.status === "disabled");
    if (destructive && actor.userId === id) throw new AuthError("CANNOT_MODIFY_SELF");
    if (action === "revoke-sessions" && actor.userId === id) throw new AuthError("CANNOT_REVOKE_CURRENT_ADMIN_SESSION");
    return this.repo.transaction(async tx => {
      // Acquire admin locks in the same order before locking an individual target.
      const admins = destructive ? await tx.lockActiveAdmins() : [];
      const target = await tx.lockUser(id);
      if (!target) throw new AuthError("USER_NOT_FOUND", 404);
      if (target.deletedAt) throw new AuthError("USER_ALREADY_DELETED", 409);
      if (action === "delete" && body.confirmUsername !== target.username) throw new AuthError("USERNAME_CONFIRMATION_MISMATCH");
      if (admins.length === 1 && admins[0] === id) throw new AuthError("LAST_ACTIVE_ADMIN_REQUIRED", 409);
      const now = this.now();
      if (!await tx.hasActiveAdminSession(actor.userId, actor.sessionId, now)) throw new AuthError("UNAUTHORIZED", 401);
      switch (action) {
        case "revoke-sessions":
          return { revokedCount: await tx.revokeAllUserSessions(id, now) };
        case "reset-password": {
          const generated = body.generateTemporary === true ? temporaryPassword() : undefined;
          await tx.setPassword(id, hashPassword(generated ?? validPassword(body.newPassword)), now);
          await tx.revokeAllUserSessions(id, now, { exceptSessionId: actor.userId === id ? actor.sessionId : undefined });
          return { user: await this.summary(tx, id, now, usage), ...(generated && { temporaryPassword: generated }) };
        }
        case "delete":
          await tx.softDeleteUser(id, now);
          break;
        case "status":
          if (body.status !== "active" && body.status !== "disabled") throw new AuthError("INVALID_AUTH_INPUT");
          await tx.changeStatus(id, body.status, now);
          break;
      }
      if (destructive) await tx.revokeAllUserSessions(id, now);
      return this.summary(tx, id, now, usage);
    });
  }
}
