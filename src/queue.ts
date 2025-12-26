import {
  Job,
  JobData,
  JobState,
  QueueConfig,
  StorageBackend,
  WorkerFunction,
} from "./types";
import { DeadLetterQueue } from "./dlq";
import { Metrics, Logger } from "./observability";

export class JobQueue {
  private jobs: Map<string, Job> = new Map();
  private pendingQueue: string[] = [];
  private workers: Map<string, WorkerFunction<any>> = new Map();
  private processingJobs: Set<string> = new Set();
  private config: QueueConfig;
  private storage: StorageBackend;
  private dlq: DeadLetterQueue;
  private metrics: Metrics;
  private logger: Logger;
  private isRunning = false;
  private processingTimer: NodeJS.Timeout | null = null;
  private persistenceInterval: NodeJS.Timeout | null = null;

  constructor(
    storage: StorageBackend,
    config?: Partial<QueueConfig>
  ) {
    this.storage = storage;
    this.dlq = new DeadLetterQueue(storage);
    this.metrics = new Metrics();
    this.logger = new Logger();

    this.config = {
      maxConcurrentWorkers: config?.maxConcurrentWorkers ?? 5,
      defaultMaxAttempts: config?.defaultMaxAttempts ?? 3,
      baseRetryDelay: config?.baseRetryDelay ?? 1000,
      maxRetryDelay: config?.maxRetryDelay ?? 60000,
    };
  }

  registerWorker<T extends JobData = JobData>(
    type: string,
    worker: WorkerFunction<T>
  ): void {
    this.workers.set(type, worker as WorkerFunction<any>);
  }

  async enqueue<T extends JobData = JobData>(
    type: string,
    data: T,
    options?: { maxAttempts?: number }
  ): Promise<string> {
    const jobId = this.generateId();
    const job: Job<T> = {
      id: jobId,
      type,
      data,
      state: JobState.PENDING,
      attempts: 0,
      maxAttempts: options?.maxAttempts ?? this.config.defaultMaxAttempts,
      createdAt: Date.now(),
    };

    this.jobs.set(jobId, job);
    this.pendingQueue.push(jobId);
    await this.persistJob(job);
    await this.persistState();
    this.logger.info("Job enqueued", jobId, { type, attempts: 0 });

    return jobId;
  }

  async start(): Promise<void> {
    if (this.isRunning) return;

    this.isRunning = true;
    await this.loadPersistedJobs();

    this.processingTimer = setInterval(() => {
      this.processNext().catch((err) => {
        this.logger.error("Error processing job", undefined, { error: err });
      });
    }, 100);

    this.persistenceInterval = setInterval(() => {
      this.persistState().catch((err) => {
        this.logger.error("Error persisting state", undefined, { error: err });
      });
    }, 1000);

    this.logger.info("Queue started");
  }

  async stop(): Promise<void> {
    this.isRunning = false;

    if (this.processingTimer) {
      clearInterval(this.processingTimer);
      this.processingTimer = null;
    }

    if (this.persistenceInterval) {
      clearInterval(this.persistenceInterval);
      this.persistenceInterval = null;
    }

    await this.persistState();
    this.logger.info("Queue stopped");
  }

  private async processNext(): Promise<void> {
    if (!this.isRunning) return;
    if (this.processingJobs.size >= this.config.maxConcurrentWorkers) return;
    if (this.pendingQueue.length === 0) return;

    let jobId: string | undefined;

    for (const id of this.pendingQueue) {
      const job = this.jobs.get(id);
      if (
        job &&
        job.state === JobState.PENDING &&
        (!job.nextRetryAt || job.nextRetryAt <= Date.now())
      ) {
        jobId = id;
        break;
      }
    }

    if (!jobId) return;

    const job = this.jobs.get(jobId);
    if (!job) return;

    this.processingJobs.add(jobId);
    job.state = JobState.PROCESSING;
    job.startedAt = Date.now();
    await this.persistJob(job);

    try {
      const worker = this.workers.get(job.type);
      if (!worker) {
        throw new Error(`No worker registered for type: ${job.type}`);
      }

      await worker(job);

      job.state = JobState.COMPLETED;
      job.completedAt = Date.now();
      const duration = job.completedAt - (job.startedAt || Date.now());
      this.metrics.recordProcessingTime(duration);
      this.metrics.recordCompleted();
      this.logger.info("Job completed", jobId, { duration });
      await this.persistJob(job);

      const index = this.pendingQueue.indexOf(jobId);
      if (index > -1) {
        this.pendingQueue.splice(index, 1);
      }
    } catch (error) {
      job.attempts++;
      job.lastError =
        error instanceof Error ? error.message : String(error);
      this.metrics.recordFailed();
      this.logger.error("Job failed", jobId, {
        attempt: job.attempts,
        maxAttempts: job.maxAttempts,
        error: job.lastError,
      });

      if (job.attempts >= job.maxAttempts) {
        job.state = JobState.FAILED;
        job.completedAt = Date.now();
        await this.dlq.add(job, `Failed after ${job.attempts} attempts`);
        this.logger.error("Job moved to DLQ", jobId, {
          reason: `Failed after ${job.attempts} attempts`,
        });

        const index = this.pendingQueue.indexOf(jobId);
        if (index > -1) {
          this.pendingQueue.splice(index, 1);
        }
      } else {
        job.state = JobState.PENDING;
        const delayMs = this.calculateBackoff(job.attempts);
        job.nextRetryAt = Date.now() + delayMs;
        this.logger.warn("Job scheduled for retry", jobId, {
          attempt: job.attempts,
          nextRetryAt: job.nextRetryAt,
          delayMs,
        });
      }

      await this.persistJob(job);
    }

    this.processingJobs.delete(jobId);
    this.metrics.recordProcessed();
    await this.updateMetrics();
  }

  private calculateBackoff(attempt: number): number {
    const exponentialDelay = this.config.baseRetryDelay * Math.pow(2, attempt - 1);
    const capped = Math.min(exponentialDelay, this.config.maxRetryDelay);
    const jittered = capped * (0.5 + Math.random() * 0.5);
    return Math.floor(jittered);
  }

  private generateId(): string {
    return `job_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  async getJob<T extends JobData = JobData>(jobId: string): Promise<Job<T> | undefined> {
    return this.jobs.get(jobId) as Job<T> | undefined;
  }

  async getJobs(filter?: { state?: JobState; type?: string }): Promise<Job[]> {
    return Array.from(this.jobs.values()).filter((job) => {
      if (filter?.state && job.state !== filter.state) return false;
      if (filter?.type && job.type !== filter.type) return false;
      return true;
    });
  }

  getMetrics() {
    return this.metrics.getMetrics();
  }

  getLogs(filter?: { jobId?: string; level?: "info" | "error" | "warn" }) {
    return this.logger.getLogs(filter);
  }

  async getDLQEntries() {
    return this.dlq.getEntries();
  }

  async reprocessFromDLQ(jobId: string): Promise<string | undefined> {
    const job = await this.dlq.reprocess(jobId);
    if (!job) return undefined;

    this.jobs.set(job.id, job);
    this.pendingQueue.push(job.id);
    await this.persistJob(job);
    this.logger.info("Job reprocessed from DLQ", jobId);

    return job.id;
  }

  async removeFromDLQ(jobId: string): Promise<boolean> {
    const result = await this.dlq.remove(jobId);
    if (result) {
      this.logger.info("Job removed from DLQ", jobId);
    }
    return result;
  }

  private async persistJob(job: Job): Promise<void> {
    await this.storage.save(`job:${job.id}`, job);
  }

  private async persistState(): Promise<void> {
    await this.storage.save("queue:pending", this.pendingQueue);
  }

  private async loadPersistedJobs(): Promise<void> {
    const pendingQueue = (await this.storage.load("queue:pending")) as string[] | undefined;
    const jobKeys = await this.storage.getAllKeys("^job:");

    for (const key of jobKeys) {
      const job = await this.storage.load(key);
      if (job && typeof job === "object") {
        const jobObj = job as Job;
        this.jobs.set(jobObj.id, jobObj);
      }
    }

    if (Array.isArray(pendingQueue)) {
      this.pendingQueue = pendingQueue.filter((id) => this.jobs.has(id));
    } else {
      this.pendingQueue = Array.from(this.jobs.values())
        .filter((job) => job.state === JobState.PENDING)
        .map((job) => job.id);
    }

    await this.updateMetrics();
    this.logger.info("State loaded from storage", undefined, {
      jobCount: this.jobs.size,
      pendingCount: this.pendingQueue.length,
    });
  }

  private async updateMetrics(): Promise<void> {
    this.metrics.setQueueSize(this.pendingQueue.length);
    const dlqSize = await this.dlq.size();
    this.metrics.setDLQSize(dlqSize);
  }
}
