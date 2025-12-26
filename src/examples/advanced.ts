import { JobQueue, FileStorage } from "../index";

interface ImageProcessingJob {
  imageUrl: string;
  userId: string;
  dimensions: { width: number; height: number };
  [key: string]: unknown;
}

interface EmailNotificationJob {
  recipient: string;
  subject: string;
  templateId: string;
  variables: Record<string, unknown>;
  [key: string]: unknown;
}

interface DataExportJob {
  exportId: string;
  datasetId: string;
  format: "csv" | "json" | "parquet";
  filters: Record<string, unknown>;
  [key: string]: unknown;
}

async function exampleProductionSetup() {
  console.log("=== Production Setup Example ===\n");

  const storage = new FileStorage("./production_queue");
  const queue = new JobQueue(storage, {
    maxConcurrentWorkers: 8,
    defaultMaxAttempts: 5,
    baseRetryDelay: 3000,
    maxRetryDelay: 300000,
  });

  queue.registerWorker<ImageProcessingJob>(
    "process-image",
    async (job) => {
      console.log(`[IMAGE] Processing ${job.data.imageUrl} for user ${job.data.userId}`);

      const downloaded = await simulateDownload(job.data.imageUrl);
      const resized = await simulateResize(
        downloaded,
        job.data.dimensions.width,
        job.data.dimensions.height
      );
      const uploadedUrl = await simulateUpload(resized, job.data.userId);

      console.log(`[IMAGE] Completed: ${uploadedUrl}`);
    }
  );

  queue.registerWorker<EmailNotificationJob>(
    "send-email",
    async (job) => {
      console.log(`[EMAIL] Sending to ${job.data.recipient}`);

      const template = await loadTemplate(job.data.templateId);
      const rendered = renderTemplate(template, job.data.variables);
      await simulateSendEmail(job.data.recipient, job.data.subject, rendered);

      console.log(`[EMAIL] Sent to ${job.data.recipient}`);
    }
  );

  queue.registerWorker<DataExportJob>(
    "export-data",
    async (job) => {
      console.log(`[EXPORT] Exporting dataset ${job.data.datasetId} as ${job.data.format}`);

      const data = await queryDataset(job.data.datasetId, job.data.filters);
      const exported = await formatData(data, job.data.format);
      const fileUrl = await uploadExport(exported, job.data.exportId);

      console.log(`[EXPORT] Completed: ${fileUrl}`);
    }
  );

  await queue.start();

  console.log("Queue started\n");

  const imageJobId = await queue.enqueue("process-image", {
    imageUrl: "https://example.com/image.jpg",
    userId: "user123",
    dimensions: { width: 500, height: 500 },
  });

  const emailJobId = await queue.enqueue("send-email", {
    recipient: "user@example.com",
    subject: "Your image is ready!",
    templateId: "image-ready",
    variables: { name: "John", url: "https://example.com/user123/image.jpg" },
  });

  const exportJobId = await queue.enqueue("export-data", {
    exportId: "export-2024-01",
    datasetId: "sales-2024",
    format: "csv",
    filters: { month: 1, year: 2024 },
  });

  console.log(`Enqueued jobs: ${imageJobId}, ${emailJobId}, ${exportJobId}\n`);

  const metricsInterval = setInterval(() => {
    const metrics = queue.getMetrics();
    console.log(`[METRICS] Pending: ${metrics.currentQueueSize}, Processed: ${metrics.totalProcessed}, Completed: ${metrics.totalCompleted}, Failed: ${metrics.totalFailed}, DLQ: ${metrics.dlqSize}, Avg Time: ${metrics.averageProcessingTime.toFixed(0)}ms`);
  }, 5000);

  await new Promise((resolve) => setTimeout(resolve, 20000));

  clearInterval(metricsInterval);

  const imageJob = await queue.getJob(imageJobId);
  const emailJob = await queue.getJob(emailJobId);
  const exportJob = await queue.getJob(exportJobId);

  console.log(`\nFinal Job States:`);
  console.log(`Image Job: ${imageJob?.state}`);
  console.log(`Email Job: ${emailJob?.state}`);
  console.log(`Export Job: ${exportJob?.state}`);

  const dlqEntries = await queue.getDLQEntries();
  if (dlqEntries.length > 0) {
    console.log(`\nDLQ Entries: ${dlqEntries.length}`);
    for (const entry of dlqEntries) {
      console.log(`  - Job ${entry.job.type}: ${entry.reason}`);
    }
  }

  await queue.stop();
  await storage.clear();

  console.log("\nQueue stopped");
}

async function simulateDownload(url: string): Promise<Buffer> {
  await new Promise((resolve) => setTimeout(resolve, 100));
  return Buffer.from("image_data");
}

async function simulateResize(
  image: Buffer,
  width: number,
  height: number
): Promise<Buffer> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  return Buffer.from(`resized_${width}x${height}`);
}

async function simulateUpload(image: Buffer, userId: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  return `https://cdn.example.com/${userId}/${Date.now()}.jpg`;
}

async function loadTemplate(templateId: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 50));
  const templates: Record<string, string> = {
    "image-ready": "Hi {{name}}, your image is ready: {{url}}",
    "export-ready": "Your export is ready: {{url}}",
  };
  return templates[templateId] || "";
}

function renderTemplate(
  template: string,
  variables: Record<string, unknown>
): string {
  let result = template;
  for (const [key, value] of Object.entries(variables)) {
    result = result.replace(`{{${key}}}`, String(value));
  }
  return result;
}

async function simulateSendEmail(
  recipient: string,
  subject: string,
  body: string
): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 100));
  if (Math.random() < 0.1) {
    throw new Error("Email service temporarily unavailable");
  }
}

async function queryDataset(
  datasetId: string,
  filters: Record<string, unknown>
): Promise<unknown[]> {
  await new Promise((resolve) => setTimeout(resolve, 300));
  return Array(100).fill({ id: 1, value: "data" });
}

async function formatData(
  data: unknown[],
  format: string
): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 200));
  if (format === "csv") {
    return data.map((item) => JSON.stringify(item)).join("\n");
  }
  return JSON.stringify(data);
}

async function uploadExport(data: string, exportId: string): Promise<string> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  return `https://exports.example.com/${exportId}.${Date.now()}`;
}

exampleProductionSetup().catch(console.error);
