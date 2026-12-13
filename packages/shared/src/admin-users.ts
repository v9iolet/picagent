import type * as z from "zod";
import type { adminUserListSchema, adminUserSummarySchema } from "./auth-schemas.js";

export type AdminUserSummary = z.infer<typeof adminUserSummarySchema>;
export type UserUsage = AdminUserSummary["stats"];
export type AdminUserList = z.infer<typeof adminUserListSchema>;
