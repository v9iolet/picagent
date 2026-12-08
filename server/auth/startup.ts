import type { Pool } from "pg";
import { backfillDefaultAdminWorkspace } from "../migrations.js";
import { PostgresAuthRepository } from "../repositories/postgres-auth-repository.js";
import { AuthService } from "./auth-service.js";

export async function initializeServerAuth(pool: Pool) {
  const authService = new AuthService(new PostgresAuthRepository(pool));
  const adminUserId = await authService.ensureDefaultAdmin();
  if (adminUserId !== null) await backfillDefaultAdminWorkspace(pool, adminUserId);
  return authService;
}
