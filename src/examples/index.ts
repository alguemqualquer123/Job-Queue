import { JobQueue, MemoryStorage, FileStorage } from "../index";

interface EmailJobData {
  to: string;
  subject: string;
  body: string;
  [key: string]: unknown;
}

interface DataProcessingJobData {
  dataSize: number;
  userId: string;
  [key: string]: unknown;
}

async function exampleMemoryStorage() {
  console.log("=== Memory Storage Example ===\n");

  const storage = new MemoryStorage();
  const queue = new JobQueue(storage, {
    maxConcurrentWorkers: 3,
    defaultMaxAttempts: 3,
    baseRetryDelay: 1000,
  });

  queue.registerWorker<EmailJobData>("send-email", async (job) => {
    console.log(`Sending email to ${job.data.to}: ${job.data.subject}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
  });

  queue.registerWorker<DataProcessingJobData>("process-data", async (job) => {
    console.log(`Processing ${job.data.dataSize}MB for user ${job.data.userId}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });

  await queue.start();

  const emailJobId = await queue.enqueue("send-email", {
    to: "user@example.com",
    subject: "Welcome",
    body: "Welcome to our service!",
  });

  const dataJobId = await queue.enqueue("process-data", {
    dataSize: 100,
    userId: "user123",
  });

  await new Promise((resolve) => setTimeout(resolve, 3000));

  const emailJob = await queue.getJob(emailJobId);
  const dataJob = await queue.getJob(dataJobId);

  console.log(`Email Job Status: ${emailJob?.state}`);
  console.log(`Data Job Status: ${dataJob?.state}`);

  const metrics = queue.getMetrics();
  console.log(`\nMetrics:`, metrics);

  await queue.stop();
}

async function exampleFileStorage() {
  console.log("\n=== File Storage Example ===\n");

  const storage = new FileStorage("./example_queue");
  const queue = new JobQueue(storage, {
    maxConcurrentWorkers: 2,
    defaultMaxAttempts: 2,
  });

  let processedCount = 0;

  queue.registerWorker("process-file", async (job) => {
    processedCount++;
    console.log(`Processing file: ${job.data.filename}`);
    if (Math.random() < 0.3) {
      throw new Error("Random processing error");
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  });

  await queue.start();

  const files = ["report.pdf", "document.docx", "image.png", "video.mp4"];

  for (const filename of files) {
    await queue.enqueue("process-file", { filename });
  }

  await new Promise((resolve) => setTimeout(resolve, 5000));

  const dlqEntries = await queue.getDLQEntries();
  console.log(`Jobs in DLQ: ${dlqEntries.length}`);

  if (dlqEntries.length > 0) {
    console.log(`DLQ Entries:`);
    for (const entry of dlqEntries) {
      console.log(`  - Job ${entry.job.id}: ${entry.reason}`);
    }
  }

  const metrics = queue.getMetrics();
  console.log(`\nMetrics:`, metrics);

  await queue.stop();
  await storage.clear();
}

async function exampleErrorHandling() {
  console.log("\n=== Error Handling Example ===\n");

  const storage = new MemoryStorage();
  const queue = new JobQueue(storage, {
    maxConcurrentWorkers: 1,
    defaultMaxAttempts: 3,
    baseRetryDelay: 500,
  });

  queue.registerWorker("unreliable-task", async (job) => {
    const random = Math.random();
    console.log(`Attempt ${job.attempts + 1}: random value = ${random.toFixed(2)}`);

    if (random < 0.8) {
      throw new Error("Service temporarily unavailable");
    }

    console.log("Task succeeded!");
  });

  await queue.start();

  const jobId = await queue.enqueue("unreliable-task", {});

  await new Promise((resolve) => setTimeout(resolve, 5000));

  const job = await queue.getJob(jobId);
  console.log(`\nFinal Job State: ${job?.state}`);
  console.log(`Total Attempts: ${job?.attempts}`);

  if (job?.state === "failed") {
    const dlqEntries = await queue.getDLQEntries();
    const dlqEntry = dlqEntries.find((e) => e.job.id === jobId);
    if (dlqEntry) {
      console.log(`DLQ Reason: ${dlqEntry.reason}`);
    }
  }

  const logs = queue.getLogs({ jobId });
  console.log(`\nJob Logs:`);
  for (const log of logs) {
    const timestamp = new Date(log.timestamp).toLocaleTimeString();
    console.log(`  [${log.level.toUpperCase()}] ${timestamp}: ${log.message}`);
  }

  await queue.stop();
}

async function runExamples() {
  await exampleMemoryStorage();
  await exampleFileStorage();
  await exampleErrorHandling();
}

runExamples().catch(console.error);
