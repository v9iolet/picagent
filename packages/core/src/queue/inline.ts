import { setTimeout as delay } from "node:timers/promises";
import { UnrecoverableError } from "bullmq";
import {
  attempts, backoffMs, prepare, QueueExecutor, queueJobId, queueNames, retention,
  type QueueCounts, type QueueJob, type QueueJobPayload, type QueueMetrics, type QueueName,
  type QueueRuntime, type RuntimeOptions,
} from "./runtime.js";

interface InlineJob {
  queue: QueueName;
  state: keyof QueueCounts;
  done: Promise<void>;
}

export class InlineTestQueueAdapter implements QueueRuntime {
  private readonly jobs = new Map<string, InlineJob>();
  private readonly finished = new Map<string, Map<string, number>>();
  private readonly executor: QueueExecutor;
  private closed = false;

  private activeImages = 0;
  private imageWaiters: Array<() => void> = [];

  constructor(private options: RuntimeOptions & { imageConcurrency?: number } = {}) {
    this.executor = new QueueExecutor(options);
  }

  register(...args: Parameters<QueueRuntime["register"]>) {
    this.executor.register(...args);
  }

  async enqueue(queue: QueueName, name: string, data: QueueJobPayload) {
    this.schedule(prepare({ queue, name, data }), 0);
  }

  async enqueueDelayed(queue: QueueName, name: string, data: QueueJobPayload, delayMs: number) {
    this.schedule(prepare({ queue, name, data }), Math.max(0, delayMs));
  }

  async enqueueFlow(parent: QueueJob, children: QueueJob[]) {
    const root = prepare(parent);
    const dependencies = children.map(prepare).map(job => this.schedule(job, 0));
    this.schedule(root, 0, dependencies);
  }

  private schedule(job: QueueJob, delayMs: number, dependencies: Promise<void>[] = []) {
    if (this.closed) throw new Error("Queue is closed");
    const key = job.queue + "/" + queueJobId(job.data.idempotencyKey);
    const existing = this.jobs.get(key);
    if (existing) return existing.done;
    const entry: InlineJob = { queue: job.queue, state: delayMs ? "delayed" : "waiting", done: Promise.resolve() };
    this.jobs.set(key, entry);
    entry.done = Promise.all(dependencies).then(async () => {
      if (delayMs) await delay(delayMs);
      for (let number = 1; number <= attempts; number++) {
        if (job.queue === "image-gen") {
          if (this.activeImages >= Math.max(1, this.options.imageConcurrency || 3))
            await new Promise<void>(resolve => this.imageWaiters.push(resolve));
          else this.activeImages++;
        }
        entry.state = "active";
        try {
          try {
            await this.executor.execute(job, number);
          } finally {
            if (job.queue === "image-gen") {
              const next = this.imageWaiters.shift();
              if (next) next();
              else this.activeImages--;
            }
          }
          this.finish(key, entry, "completed");
          return;
        } catch (error) {
          if (number === attempts || error instanceof UnrecoverableError) {
            this.finish(key, entry, "failed");
            return;
          }
          entry.state = "delayed";
          await delay((this.options.backoffMs ?? backoffMs) * 2 ** (number - 1));
        }
      }
    });
    return entry.done;
  }

  private finish(key: string, entry: InlineJob, state: keyof typeof retention) {
    entry.state = state;
    const group = entry.queue + "/" + state;
    const history = this.finished.get(group) ?? new Map<string, number>();
    this.finished.set(group, history);
    const now = Date.now();
    history.set(key, now);
    const { age, count } = retention[state];
    for (const [id, time] of history) {
      if (history.size <= count && now - time < age * 1000) break;
      this.jobs.delete(id);
      history.delete(id);
    }
  }

  async getQueueMetrics() {
    const metrics = {} as QueueMetrics;
    for (const name of queueNames) metrics[name] = { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 };
    for (const job of this.jobs.values()) metrics[job.queue][job.state]++;
    return metrics;
  }

  async close() {
    // A running stage can still enqueue children while draining.
    while (true) {
      const pending = [...this.jobs.values()].filter(job => job.state !== "completed" && job.state !== "failed");
      if (!pending.length) break;
      await Promise.all(pending.map(job => job.done));
    }
    this.closed = true;
  }
}
