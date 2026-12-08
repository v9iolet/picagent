import test from "node:test";
import { MemoryAuthRepository } from "../server/repositories/memory-auth-repository.js";
import { exerciseAdminUsers } from "./admin-users-contract.js";

test("管理员用户管理 HTTP 契约（内存仓储）", () => exerciseAdminUsers(new MemoryAuthRepository()));
