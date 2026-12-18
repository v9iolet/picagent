import { createHash, randomBytes } from "node:crypto";
import { context, propagation, ROOT_CONTEXT, SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import { UnrecoverableError } from "bullmq";
import { isWorkspaceContextEnforced, runWithOwnerUserId, runWithRequestActor } from "../auth/request-actor.js";
import { runWithRequestId } from "../observability.js";
import { AuthError } from "../errors/auth.js";

export const queueNames = ["llm-plan", "image-gen", "video-submit", "video-poll"] as const;
export type QueueName = typeof queueNames[number];
export const queueStates = ["waiting", "active", "delayed", "failed", "completed"] as const;
export type QueueCounts = Record<typeof queueStates[number], number>;
export type QueueMetrics = Record<QueueName, QueueCounts>;

export interface BaseQueueJobPayload {
  ownerUserId: string | null;
  idempotencyKey: string;
  requestId: string;
  traceContext?: Record<string, string>;
}

export interface QueueJobPayload extends BaseQueueJobPayload {
  jobId?: string;
  suiteId?: string;
  versionId?: string;
}

export interface QueueJob {
  queue: QueueName;
  name: string;
  data: QueueJobPayload;
}

export type QueueHandler = (data: QueueJobPayload, attempt: { number: number; last: boolean }) => Promise<void>;

export interface QueueRuntime {
  register(queue: QueueName, name: string, handler: QueueHandler): void;
  enqueue(queue: QueueName, name: string, data: QueueJobPayload): Promise<void>;
  enqueueDelayed(queue: QueueName, name: string, data: QueueJobPayload, delayMs: number): Promise<void>;
  // Parent reads terminal results from the repository, including failed children.
  enqueueFlow(parent: QueueJob, children: QueueJob[]): Promise<void>;
  readonly maxAgeMs?: number;
  jobState(name: QueueName, key: string): Promise<"missing" | "terminal" | "pending">;
  hasPendingJob(name: QueueName, key: string): Promise<boolean>;
  getQueueMetrics(): Promise<QueueMetrics>;
  close(): Promise<void>;
}

export interface RuntimeOptions {
  enforceWorkspaceContext?: boolean;
  backoffMs?: number;
}

export const defaultReconcileAgeMs = 86_400_000;
export const attempts = 3;
export const backoffMs = 5000;
export const retention = {
  completed: { count: 500, age: 86400 },
  failed: { count: 1000, age: 7 * 86400 },
};

export function queueJobId(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length <= 256 && !!value.trim() &&
    !/base64,|^data:|iVBORw0KGgo|\/9j\/|[a-z0-9+/_-]{128,}/i.test(value);
}

// An allowlist also rejects nested buffers, Buffer.toJSON(), and unexpected model input.
const fields = new Set(["suiteId", "jobId", "versionId", "requestId", "idempotencyKey", "ownerUserId", "traceContext"]);
function validate({ name, queue, data }: QueueJob) {
  if (!queueNames.includes(queue) || !identifier(name) || !identifier(data?.idempotencyKey) || !identifier(data.requestId) ||
      (data.ownerUserId !== null && !identifier(data.ownerUserId)) ||
      Object.entries(data).some(([key, value]) =>
        !fields.has(key) || (value !== undefined && key !== "traceContext" && key !== "ownerUserId" && !identifier(value)))) {
    throw new UnrecoverableError("Queue payload must contain only lightweight identifiers");
  }
  if (data.traceContext !== undefined) {
    const carrier = data.traceContext;
    if (!carrier || Object.getPrototypeOf(carrier) !== Object.prototype ||
        Object.keys(carrier).some(k => k !== "traceparent" && k !== "tracestate") ||
        !identifier(carrier.traceparent) || !/^[\da-f]{2}-[\da-f]{32}-[\da-f]{16}-[\da-f]{2}$/.test(carrier.traceparent) ||
        (carrier.tracestate !== undefined && !identifier(carrier.tracestate))) {
      throw new UnrecoverableError("Invalid W3C trace context");
    }
  }
}

export function prepare(job: QueueJob): QueueJob {
  validate(job);
  const carrier: Record<string, string> = {};
  propagation.inject(context.active(), carrier);
  const data = structuredClone(job.data);
  if (carrier.traceparent) {
    data.traceContext = { traceparent: carrier.traceparent };
    if (identifier(carrier.tracestate)) data.traceContext.tracestate = carrier.tracestate;
  }
  // Offline and library callers may have no SDK installed. Supply a valid
  // W3C root so every persisted job still has explicit trace metadata.
  data.traceContext ??= { traceparent: `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-00` };
  validate({ ...job, data });
  return { ...job, data };
}

export function isTransientError(error: unknown): boolean {
  if (!error || typeof error !== "object" || error instanceof AuthError || error instanceof UnrecoverableError) return false;
  const e = error as { status?: number; statusCode?: number; httpStatus?: number; code?: string; message?: string; name?: string; cause?: unknown };
  if (/_NOT_CONFIGURED|CONTENT_SAFETY|VALIDATION/i.test([e.code, e.message].join(" "))) return false;
  if (/\bOBJECT_READ_(FAILED|TIMEOUT)\b/.test([e.code, e.message].join(" "))) return true;
  const status = e.status ?? e.statusCode ?? e.httpStatus ?? Number(e.message?.match(/(?:^|HTTP[_ :]*|\s)([45]\d\d)\b/i)?.[1]);
  if (status) return status === 429 || status === 408 || (status >= 500 && status < 600);
  return /^(?:EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EPIPE|UND_ERR_.*TIMEOUT|UND_ERR_SOCKET)$/.test(e.code ?? "") ||
    e.name === "TimeoutError" || e.name === "AbortError" || /timeout|timed out|fetch failed|socket hang up/i.test(e.message ?? "") ||
    (e.cause !== error && isTransientError(e.cause));
}

export class QueueExecutor {
  private handlers = new Map<string, QueueHandler>();
  constructor(private options: RuntimeOptions) {}

  register(queue: QueueName, name: string, handler: QueueHandler) {
    const key = queue + "/" + name;
    if (this.handlers.has(key)) throw new Error("Duplicate queue handler: " + key);
    this.handlers.set(key, handler);
  }

  assertRegistered(queue: QueueName, name: string) {
    if (!this.handlers.has(queue + "/" + name)) throw new Error("Unknown queue handler: " + queue + "/" + name);
  }

  async execute(job: QueueJob, number: number, limit = attempts) {
    const { queue, name, data } = job;
    if ((isWorkspaceContextEnforced() || this.options.enforceWorkspaceContext) && !identifier(data?.ownerUserId)) {
      throw new UnrecoverableError("Authenticated queue job requires ownerUserId");
    }
    validate(job);
    const handler = this.handlers.get(queue + "/" + name);
    if (!handler) throw new UnrecoverableError("Unknown queue handler: " + queue + "/" + name);
    const parent = propagation.extract(ROOT_CONTEXT, data.traceContext ?? {});
    const run = () => context.with(parent, () => trace.getTracer("picagent").startActiveSpan("queue.consume", {
      kind: SpanKind.CONSUMER,
      attributes: { "request.id": data.requestId, "messaging.destination.name": queue, "job.name": name, "job.attempt": number },
    }, async span => {
      try { await handler(data, { number, last: number >= limit }); }
      catch (error) {
        // Provider errors may include the full response (including image data).
        const message = isTransientError(error) ? "TRANSIENT_QUEUE_ERROR" : "QUEUE_JOB_FAILED";
        span.recordException({ name: "QueueError", message });
        span.setStatus({ code: SpanStatusCode.ERROR, message });
        throw error;
      } finally { span.end(); }
    }));
    try {
      await runWithRequestId(data.requestId, () => data.ownerUserId ? runWithOwnerUserId(data.ownerUserId, run) : runWithRequestActor({ kind: "offline_test" }, run));
    } catch (error) {
      // BullMQ persists failedReason and stacktrace, even for retried attempts.
      // Keep machine-readable codes but never copy arbitrary provider responses into Redis.
      const transient = isTransientError(error);
      const message = error instanceof AuthError ? error.code : error instanceof Error ? error.message : "";
      const reason = /^[A-Z][A-Z0-9_]{1,79}$/.test(message) ? message
        : transient ? "TRANSIENT_QUEUE_ERROR" : "QUEUE_JOB_FAILED";
      throw transient ? new Error(reason) : new UnrecoverableError(reason);
    }
  }
}
