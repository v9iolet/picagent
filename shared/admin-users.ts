import type { AuthUser } from "./auth.js";

export interface UserUsage {
  productCardCount: number;
  suiteBatchCount: number;
}

export interface AdminUserSummary extends AuthUser {
  status: "active" | "disabled";
  deletedAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  activeSessionCount: number;
  stats: UserUsage;
}

export interface AdminUserList {
  items: AdminUserSummary[];
  total: number;
  page: number;
  pageSize: number;
  summary: { totalActive: number; totalDisabled: number; totalAdmins: number };
}
