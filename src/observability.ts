import { QueueMetrics } from "./types";

export class Metrics {
  private totalProcessed = 0;
  private totalFailed = 0;
  private totalCompleted = 0;
  private processingTimes: number[] = [];
  private currentQueueSize = 0;
  private dlqSize = 0;

  recordProcessingTime(duration: number): void {
    this.processingTimes.push(duration);
    if (this.processingTimes.length > 10000) {
      this.processingTimes = this.processingTimes.slice(-10000);
    }
  }

  recordProcessed(): void {
    this.totalProcessed++;
  }

  recordCompleted(): void {
    this.totalCompleted++;
  }

  recordFailed(): void {
    this.totalFailed++;
  }

  setQueueSize(size: number): void {
    this.currentQueueSize = size;
  }

  setDLQSize(size: number): void {
    this.dlqSize = size;
  }

  getMetrics(): QueueMetrics {
    const averageProcessingTime =
      this.processingTimes.length > 0
        ? this.processingTimes.reduce((a, b) => a + b, 0) /
          this.processingTimes.length
        : 0;

    return {
      totalProcessed: this.totalProcessed,
      totalFailed: this.totalFailed,
      totalCompleted: this.totalCompleted,
      currentQueueSize: this.currentQueueSize,
      averageProcessingTime,
      dlqSize: this.dlqSize,
    };
  }

  reset(): void {
    this.totalProcessed = 0;
    this.totalFailed = 0;
    this.totalCompleted = 0;
    this.processingTimes = [];
    this.currentQueueSize = 0;
    this.dlqSize = 0;
  }
}

export interface LogEntry {
  level: "info" | "error" | "warn";
  timestamp: number;
  jobId?: string;
  message: string;
  context?: unknown;
}

export class Logger {
  private logs: LogEntry[] = [];
  private maxLogs = 10000;

  info(message: string, jobId?: string, context?: unknown): void {
    this.log("info", message, jobId, context);
  }

  error(message: string, jobId?: string, context?: unknown): void {
    this.log("error", message, jobId, context);
  }

  warn(message: string, jobId?: string, context?: unknown): void {
    this.log("warn", message, jobId, context);
  }

  private log(
    level: "info" | "error" | "warn",
    message: string,
    jobId?: string,
    context?: unknown
  ): void {
    const entry: LogEntry = {
      level,
      timestamp: Date.now(),
      jobId,
      message,
      context,
    };
    this.logs.push(entry);
    if (this.logs.length > this.maxLogs) {
      this.logs = this.logs.slice(-this.maxLogs);
    }
  }

  getLogs(
    filter?: {
      jobId?: string;
      level?: "info" | "error" | "warn";
      since?: number;
    }
  ): LogEntry[] {
    return this.logs.filter((log) => {
      if (filter?.jobId && log.jobId !== filter.jobId) return false;
      if (filter?.level && log.level !== filter.level) return false;
      if (filter?.since && log.timestamp < filter.since) return false;
      return true;
    });
  }

  clear(): void {
    this.logs = [];
  }
}
