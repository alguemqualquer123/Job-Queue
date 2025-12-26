import * as fs from "fs";
import * as path from "path";
import { StorageBackend } from "./types";

export class MemoryStorage implements StorageBackend {
  private store: Map<string, unknown> = new Map();

  async save(key: string, value: unknown): Promise<void> {
    this.store.set(key, JSON.parse(JSON.stringify(value)));
  }

  async load(key: string): Promise<unknown> {
    return this.store.get(key);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async exists(key: string): Promise<boolean> {
    return this.store.has(key);
  }

  async getAllKeys(pattern: string): Promise<string[]> {
    const regex = new RegExp(pattern);
    return Array.from(this.store.keys()).filter((key) => regex.test(key));
  }

  async clear(): Promise<void> {
    this.store.clear();
  }
}

export class FileStorage implements StorageBackend {
  private basePath: string;
  private keyMapping: Map<string, string> = new Map();

  constructor(basePath: string = "./queue_storage") {
    this.basePath = basePath;
    if (!fs.existsSync(basePath)) {
      fs.mkdirSync(basePath, { recursive: true });
    }
  }

  private getFilePath(key: string): string {
    const sanitized = key.replace(/[^a-zA-Z0-9._-]/g, "_");
    return path.join(this.basePath, `${sanitized}.json`);
  }

  private sanitizeKey(key: string): string {
    return key.replace(/[^a-zA-Z0-9._-]/g, "_");
  }

  async save(key: string, value: unknown): Promise<void> {
    const filePath = this.getFilePath(key);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.keyMapping.set(this.sanitizeKey(key), key);
    fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
  }

  async load(key: string): Promise<unknown> {
    const filePath = this.getFilePath(key);
    if (!fs.existsSync(filePath)) {
      return undefined;
    }
    const data = fs.readFileSync(filePath, "utf-8");
    return JSON.parse(data);
  }

  async delete(key: string): Promise<void> {
    const filePath = this.getFilePath(key);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    this.keyMapping.delete(this.sanitizeKey(key));
  }

  async exists(key: string): Promise<boolean> {
    return fs.existsSync(this.getFilePath(key));
  }

  async getAllKeys(pattern: string): Promise<string[]> {
    if (!fs.existsSync(this.basePath)) {
      return [];
    }
    const files = fs.readdirSync(this.basePath);
    const regexStr = pattern.replace(/[^a-zA-Z0-9.$^()|*+?{}[\]\\-]/g, (char) => {
      if (char === ":") return "_";
      return "\\" + char;
    });
    const regex = new RegExp(regexStr);
    return files
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.replace(/\.json$/, ""))
      .filter((file) => regex.test(file))
      .map((sanitized) => {
        const original = this.keyMapping.get(sanitized);
        return original || sanitized.replace(/_/g, ":");
      });
  }

  async clear(): Promise<void> {
    if (fs.existsSync(this.basePath)) {
      fs.rmSync(this.basePath, { recursive: true, force: true });
      fs.mkdirSync(this.basePath, { recursive: true });
    }
    this.keyMapping.clear();
  }
}
