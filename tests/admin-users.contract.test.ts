import test from "node:test";
import { MemoryAuthRepository } from "@picagent/core/repositories/memory-auth-repository";
import { exerciseAdminUsers } from "./admin-users-contract.js";

test("管理员用户管理 HTTP 契约（内存仓储）", () => exerciseAdminUsers(new MemoryAuthRepository()));
