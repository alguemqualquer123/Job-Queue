import { Job, JobState, DeadLetterEntry, StorageBackend } from "./types";

export class DeadLetterQueue {
  private storage: StorageBackend;
  private dlqKey = "dlq:entries";

  constructor(storage: StorageBackend) {
    this.storage = storage;
  }

  async add(job: Job, reason: string): Promise<void> {
    const entries = (await this.getEntries()) || [];
    const entry: DeadLetterEntry = {
      job,
      reason,
      timestamp: Date.now(),
    };
    entries.push(entry);
    await this.storage.save(this.dlqKey, entries);
  }

  async getEntries(): Promise<DeadLetterEntry[]> {
    const entries = await this.storage.load(this.dlqKey);
    return Array.isArray(entries) ? entries : [];
  }

  async getEntry(jobId: string): Promise<DeadLetterEntry | undefined> {
    const entries = await this.getEntries();
    return entries.find((entry) => entry.job.id === jobId);
  }

  async reprocess(jobId: string): Promise<Job | undefined> {
    const entries = await this.getEntries();
    const index = entries.findIndex((entry) => entry.job.id === jobId);

    if (index === -1) {
      return undefined;
    }

    const [entry] = entries.splice(index, 1);
    await this.storage.save(this.dlqKey, entries);

    const job = entry.job;
    job.state = JobState.PENDING;
    job.attempts = 0;
    job.lastError = undefined;
    job.nextRetryAt = undefined;

    return job;
  }

  async remove(jobId: string): Promise<boolean> {
    const entries = await this.getEntries();
    const filtered = entries.filter((entry) => entry.job.id !== jobId);

    if (filtered.length === entries.length) {
      return false;
    }

    await this.storage.save(this.dlqKey, filtered);
    return true;
  }

  async clear(): Promise<void> {
    await this.storage.delete(this.dlqKey);
  }

  async size(): Promise<number> {
    const entries = await this.getEntries();
    return entries.length;
  }
}
