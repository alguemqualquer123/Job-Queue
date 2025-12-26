import { Job, JobData, JobState } from "../types";
import { MemoryStorage, FileStorage } from "../storage";
import { JobQueue } from "../queue";
import { Logger, LogEntry } from "../observability";

async function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runTests(): Promise<void> {
  console.log("=== Job Queue Tests ===\n");

  const tests: { name: string; fn: () => Promise<void> }[] = [];
  let passed = 0;
  let failed = 0;

  const test = (name: string, fn: () => Promise<void>) => {
    tests.push({ name, fn });
  };

  const assert = (condition: boolean, message: string) => {
    if (!condition) {
      throw new Error(`Assertion failed: ${message}`);
    }
  };

  test("Enqueue and process single job", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage, { maxConcurrentWorkers: 2 });

    let processed = false;
    queue.registerWorker("test", async () => {
      processed = true;
    });

    await queue.start();
    const jobId = await queue.enqueue("test", { value: 42 });
    await delay(500);

    const job = await queue.getJob(jobId);
    assert(processed, "Worker should have processed the job");
    assert(job?.state === JobState.COMPLETED, "Job should be completed");

    await queue.stop();
  });

  test("Process multiple jobs concurrently", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage, { maxConcurrentWorkers: 3 });

    let processedCount = 0;
    const processedJobs: string[] = [];

    queue.registerWorker("concurrent", async (job: Job) => {
      processedJobs.push(job.id);
      await delay(100);
      processedCount++;
    });

    await queue.start();

    const jobIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const jobId = await queue.enqueue("concurrent", { index: i });
      jobIds.push(jobId);
    }

    await delay(1500);

    assert(processedCount === 5, `Expected 5 processed jobs, got ${processedCount}`);
    assert(
      jobIds.every((id) => processedJobs.includes(id)),
      "All jobs should be processed"
    );

    await queue.stop();
  });

  test("Retry with exponential backoff", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage, {
      maxConcurrentWorkers: 1,
      defaultMaxAttempts: 3,
      baseRetryDelay: 100,
      maxRetryDelay: 500,
    });

    let attemptCount = 0;

    queue.registerWorker("retry-test", async (job: Job) => {
      attemptCount++;
      if (attemptCount < 3) {
        throw new Error("Intentional failure");
      }
    });

    await queue.start();
    const jobId = await queue.enqueue("retry-test", {});
    await delay(2000);

    const job = await queue.getJob(jobId);
    assert(job?.state === JobState.COMPLETED, "Job should eventually complete");
    assert(attemptCount === 3, `Expected 3 attempts, got ${attemptCount}`);

    await queue.stop();
  });

  test("Failed jobs go to DLQ", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage, {
      maxConcurrentWorkers: 1,
      defaultMaxAttempts: 2,
      baseRetryDelay: 50,
    });

    queue.registerWorker("fail-test", async () => {
      throw new Error("Always fails");
    });

    await queue.start();
    const jobId = await queue.enqueue("fail-test", { data: "test" });
    await delay(1500);

    const dlqEntries = await queue.getDLQEntries();
    assert(dlqEntries.length === 1, "Failed job should be in DLQ");
    assert(dlqEntries[0].job.id === jobId, "Correct job should be in DLQ");
    assert(
      dlqEntries[0].reason.includes("Failed after"),
      "DLQ should have failure reason"
    );

    const job = await queue.getJob(jobId);
    assert(job?.state === JobState.FAILED, "Job state should be FAILED");

    await queue.stop();
  });

  test("Reprocess job from DLQ", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage, {
      maxConcurrentWorkers: 1,
      defaultMaxAttempts: 1,
      baseRetryDelay: 50,
    });

    let retrySucceeded = false;
    let originalFailures = 0;

    queue.registerWorker("dlq-reprocess", async (job: Job) => {
      if (!retrySucceeded && originalFailures === 0) {
        originalFailures++;
        throw new Error("First attempt fails");
      }
      retrySucceeded = true;
    });

    await queue.start();
    const jobId = await queue.enqueue("dlq-reprocess", {});
    await delay(500);

    let dlqEntries = await queue.getDLQEntries();
    assert(dlqEntries.length === 1, "Job should be in DLQ after failure");

    await queue.reprocessFromDLQ(jobId);
    await delay(500);

    const job = await queue.getJob(jobId);
    assert(job?.state === JobState.COMPLETED, "Job should succeed after reprocessing");
    assert(retrySucceeded, "Reprocessing should succeed");

    dlqEntries = await queue.getDLQEntries();
    assert(dlqEntries.length === 0, "Job should be removed from DLQ after success");

    await queue.stop();
  });

  test("Persistence across restarts", async () => {
    const storage = new MemoryStorage();
    let queue = new JobQueue(storage);

    queue.registerWorker("persist-test", async () => {
      throw new Error("Simulate crash");
    });

    await queue.start();
    const jobId = await queue.enqueue("persist-test", { value: 123 });
    await delay(500);
    await queue.stop();

    queue = new JobQueue(storage);
    queue.registerWorker("persist-test", async () => {});

    await queue.start();
    const jobBefore = await queue.getJob(jobId);
    assert(jobBefore !== undefined, "Job should be persisted");

    await delay(1000);
    await queue.stop();

    const jobAfter = await queue.getJob(jobId);
    assert(jobAfter?.state === JobState.COMPLETED, "Job should complete after restart");
  });

  test("Metrics tracking", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage);

    queue.registerWorker("metrics-test", async (job: Job) => {
      await delay(50);
    });

    await queue.start();

    for (let i = 0; i < 3; i++) {
      await queue.enqueue("metrics-test", { index: i });
    }

    await delay(1000);

    const metrics = queue.getMetrics();
    assert(metrics.totalProcessed === 3, "Should track processed jobs");
    assert(metrics.totalCompleted === 3, "Should track completed jobs");
    assert(metrics.averageProcessingTime > 0, "Should calculate processing time");

    await queue.stop();
  });

  test("Multiple job types", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage);

    const results: { type: string; id: string }[] = [];

    queue.registerWorker("type-a", async (job: Job) => {
      results.push({ type: "type-a", id: job.id });
    });

    queue.registerWorker("type-b", async (job: Job) => {
      results.push({ type: "type-b", id: job.id });
    });

    await queue.start();

    const jobA1 = await queue.enqueue("type-a", {});
    const jobB1 = await queue.enqueue("type-b", {});
    const jobA2 = await queue.enqueue("type-a", {});

    await delay(500);

    assert(results.length === 3, "All jobs should be processed");
    assert(results.filter((r) => r.type === "type-a").length === 2, "Type-a jobs");
    assert(results.filter((r) => r.type === "type-b").length === 1, "Type-b jobs");

    await queue.stop();
  });

  test("File storage persistence", async () => {
    const storage = new FileStorage("./test_queue_storage");
    let queue = new JobQueue(storage);

    queue.registerWorker("file-persist", async () => {
      throw new Error("Intentional failure");
    });

    await queue.start();
    const jobId = await queue.enqueue("file-persist", { test: "data" });
    await delay(500);
    await queue.stop();

    queue = new JobQueue(storage);
    let executed = false;
    queue.registerWorker("file-persist", async () => {
      executed = true;
    });

    await queue.start();
    const jobLoaded = await queue.getJob(jobId);
    assert(jobLoaded !== undefined, "Job should be loaded from file storage");

    await delay(1000);
    await queue.stop();

    const job = await queue.getJob(jobId);
    assert(job !== undefined, "Job should still exist");
    assert(executed, "Job should be retried and complete");

    await storage.clear();
  });

  test("Logging and error tracking", async () => {
    const storage = new MemoryStorage();
    const queue = new JobQueue(storage);

    queue.registerWorker("log-test", async (job: Job) => {
      if (job.data.shouldFail) {
        throw new Error("Test error message");
      }
    });

    await queue.start();
    const failingJobId = await queue.enqueue("log-test", { shouldFail: true });
    const passingJobId = await queue.enqueue("log-test", { shouldFail: false });

    await delay(1000);

    const allLogs = queue.getLogs();
    assert(allLogs.length > 0, "Should have logs");

    const failingLogs = queue.getLogs({ jobId: failingJobId, level: "error" });
    assert(failingLogs.length > 0, "Should have error logs for failing job");

    const passingLogs = queue.getLogs({ jobId: passingJobId });
    assert(passingLogs.some((l: LogEntry) => l.level === "info"), "Should have info logs for success");

    await queue.stop();
  });

  for (const { name, fn } of tests) {
    try {
      await fn();
      console.log(`✓ ${name}`);
      passed++;
    } catch (error) {
      console.log(
        `✗ ${name}: ${error instanceof Error ? error.message : String(error)}`
      );
      failed++;
    }
  }

  console.log(`\n=== Results ===`);
  console.log(`Passed: ${passed}`);
  console.log(`Failed: ${failed}`);
  console.log(`Total: ${passed + failed}`);

  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(console.error);
