import { workspaceOwnerId } from "../auth/request-actor.js";
import { randomUUID } from "node:crypto";
import type { ReversePlan, ReverseRepository } from "../types.js";

export class MemoryReverseRepository implements ReverseRepository {
  private owners = new Map<string, string | null>();
  private plans = new Map<string, ReversePlan>();
  private idempotency = new Map<string, string>();
  async createPlan(idempotencyKey?: string) {
    if (idempotencyKey) idempotencyKey = JSON.stringify([workspaceOwnerId(), idempotencyKey]);
    if (idempotencyKey) { const existing = this.idempotency.get(idempotencyKey); if (existing) return { plan: this.plans.get(existing)!, duplicate: true }; }
    const now = new Date().toISOString();
    const plan: ReversePlan = { id: randomUUID(), mode: "main", status: "draft", baselineReferenceId: null, references: [], createdAt: now, updatedAt: now };
    this.owners.set(plan.id, workspaceOwnerId());
    this.plans.set(plan.id, plan); if (idempotencyKey) this.idempotency.set(idempotencyKey, plan.id); return { plan, duplicate: false };
  }
  async getPlan(id: string) { return this.owners.get(id) === workspaceOwnerId() ? this.plans.get(id) ?? null : null; }
  async listPlans() { return [...this.plans.values()].filter(plan => this.owners.get(plan.id) === workspaceOwnerId()).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)); }
  async savePlan(plan: ReversePlan) {
    if (this.plans.has(plan.id) && !await this.getPlan(plan.id)) throw new Error("INVALID_REVERSE_PLAN");
    this.owners.set(plan.id, workspaceOwnerId());
    this.plans.set(plan.id, plan); return plan; }
}
