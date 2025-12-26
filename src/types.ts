export enum JobState {
  PENDING = "pending",
  PROCESSING = "processing",
  COMPLETED = "completed",
  FAILED = "failed",
}

export interface JobData {
  [key: string]: unknown;
}

export interface Job<T extends JobData = JobData> {
  id: string;
  type: string;
  data: T;
  state: JobState;
  attempts: number;
  maxAttempts: number;
  lastError?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  nextRetryAt?: number;
}

export interface JobResult {
  success: boolean;
  data?: unknown;
  error?: string;
}

export interface WorkerFunction<T extends JobData = JobData> {
  (job: Job<T>): Promise<void>;
}

export interface QueueConfig {
  maxConcurrentWorkers: number;
  defaultMaxAttempts: number;
  baseRetryDelay: number;
  maxRetryDelay: number;
}

export interface StorageBackend {
  save(key: string, value: unknown): Promise<void>;
  load(key: string): Promise<unknown>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  getAllKeys(pattern: string): Promise<string[]>;
  clear(): Promise<void>;
}

export interface QueueMetrics {
  totalProcessed: number;
  totalFailed: number;
  totalCompleted: number;
  currentQueueSize: number;
  averageProcessingTime: number;
  dlqSize: number;
}

export interface DeadLetterEntry {
  job: Job;
  reason: string;
  timestamp: number;
}
