import { FlowProducer, Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import type { loadQueueConfig } from "../config.js";
import {
  attempts, backoffMs, prepare, QueueExecutor, queueJobId, queueNames, queueStates, retention,
  type QueueJob, type QueueJobPayload, type QueueMetrics, type QueueName, type QueueRuntime, type RuntimeOptions,
} from "./runtime.js";

type QueueConfig = ReturnType<typeof loadQueueConfig> & RuntimeOptions;
const lockDuration = { "llm-plan": 180_000, "image-gen": 660_000, "video-submit": 120_000, "video-poll": 180_000 };

function logError(error: Error) {
  console.error("[queue] Redis/BullMQ error:", error.message);
}

export class BullMQQueueAdapter implements QueueRuntime {
  private readonly queues = {} as Record<QueueName, Queue<QueueJobPayload>>;
  private readonly flows: FlowProducer;
  private readonly executor: QueueExecutor;
  private readonly workers: Worker[] = [];
  private workerConnection?: Redis;

  private constructor(private config: QueueConfig, private connection: Redis) {
    this.executor = new QueueExecutor(config);
    const options = { connection, prefix: config.prefix };
    this.flows = new FlowProducer(options);
    this.flows.on("error", logError);
    for (const name of queueNames) {
      this.queues[name] = new Queue<QueueJobPayload>(name, options);
      this.queues[name].on("error", logError);
    }
  }

  static async connect(config: QueueConfig) {
    if (!config.redisUrl) throw new Error("Missing REDIS_URL");
    const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 1, lazyConnect: true });
    redis.on("error", logError);
    try {
      await redis.connect();
      const reply = await redis.config("GET", "maxmemory-policy").catch(() => []);
      const policy = Array.isArray(reply) ? reply : [];
      if (policy[1] !== "noeviction") {
        console.warn("[queue] Redis maxmemory-policy=" + (policy[1] ?? "unknown (CONFIG GET unavailable)") +
          ". Set maxmemory-policy noeviction to prevent job loss.");
      }
      return new BullMQQueueAdapter(config, redis);
    } catch (error) {
      redis.disconnect();
      throw error;
    }
  }

  register(...args: Parameters<QueueRuntime["register"]>) {
    this.executor.register(...args);
  }

  assertRegistered(queue: QueueName, name: string) {
    this.executor.assertRegistered(queue, name);
  }

  async startWorkers() {
    if (this.workerConnection) throw new Error("Workers already started");
    // Blocking consumers must reconnect indefinitely. API producers fail fast instead.
    this.workerConnection = this.connection.duplicate({ maxRetriesPerRequest: null });
    this.workerConnection.on("error", logError);
    for (const lane of ["image-gen", "video-submit"] as const) {
      await this.queues[lane].setGlobalConcurrency(this.config.concurrency[lane]);
    }
    for (const queue of queueNames) {
      const worker = new Worker<QueueJobPayload>(queue, job => this.executor.execute(
        { queue, name: job.name, data: job.data }, job.attemptsMade + 1, job.opts.attempts || 1,
      ), {
        connection: this.workerConnection, prefix: this.config.prefix,
        concurrency: this.config.concurrency[queue], lockDuration: lockDuration[queue],
        limiter: queue === "image-gen" ? this.config.imageLimiter : undefined,
      });
      worker.on("error", logError);
      this.workers.push(worker);
    }
    await Promise.all(this.workers.map(worker => worker.waitUntilReady()));
  }

  private options(data: QueueJobPayload) {
    return {
      jobId: queueJobId(data.idempotencyKey), attempts,
      backoff: { type: "exponential", delay: this.config.backoffMs ?? backoffMs },
      removeOnComplete: retention.completed,
      removeOnFail: retention.failed,
    };
  }

  async enqueue(queue: QueueName, name: string, data: QueueJobPayload) {
    await this.enqueueDelayed(queue, name, data, 0);
  }

  async enqueueDelayed(queue: QueueName, name: string, data: QueueJobPayload, delay: number) {
    const job = prepare({ queue, name, data });
    await this.queues[queue].add(name, job.data, { ...this.options(job.data), delay: Math.max(0, delay) });
  }

  async enqueueFlow(parent: QueueJob, children: QueueJob[]) {
    const node = (job: QueueJob, child: boolean) => ({
      queueName: job.queue, name: job.name, data: prepare(job).data, prefix: this.config.prefix,
      opts: { ...this.options(job.data), ignoreDependencyOnFailure: child },
    });
    await this.flows.add({ ...node(parent, false), children: children.map(child => node(child, true)) });
  }

  async getQueueMetrics() {
    const metrics = {} as QueueMetrics;
    await Promise.all(queueNames.map(async name => {
      const { waiting, active, delayed, failed, completed } = await this.queues[name].getJobCounts(...queueStates);
      metrics[name] = { waiting, active, delayed, failed, completed };
    }));
    return metrics;
  }

  get maxAgeMs() { return this.config.maxAgeMs; }

  async jobState(name: QueueName, key: string) {
    const state = await this.queues[name].getJobState(queueJobId(key));
    if (state === "unknown") return "missing" as const;
    return state === "completed" || state === "failed" ? "terminal" as const : "pending" as const;
  }

  async hasPendingJob(name: QueueName, key: string) {
    return await this.jobState(name, key) === "pending";
  }

  async close() {
    const closeAll = (items: Array<{ close(): Promise<void> }>) =>
      Promise.allSettled(items.map(async item => item.close()));
    try {
      const results = await closeAll(this.workers);
      results.push(...await closeAll([this.flows, ...Object.values(this.queues)]));
      const failure = results.find(result => result.status === "rejected");
      if (failure) throw failure.reason;
    } finally {
      this.workerConnection?.disconnect();
      this.connection.disconnect();
    }
  }
}
