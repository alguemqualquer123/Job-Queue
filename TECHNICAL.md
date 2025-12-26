# Job Queue System - Documentação Técnica

## Visão Geral

Sistema robusto de processamento assíncrono de jobs em TypeScript, implementado sem dependências externas de filas. Suporta persistência, retry automático com backoff exponencial, Dead Letter Queue e observabilidade completa.

## Arquitetura

### Componentes Principais

#### JobQueue
Orquestrador central que gerencia o ciclo de vida dos jobs.

```typescript
class JobQueue {
  registerWorker<T extends JobData>(type: string, worker: WorkerFunction<T>): void
  async enqueue<T extends JobData>(type: string, data: T, options?: { maxAttempts?: number }): Promise<string>
  async start(): Promise<void>
  async stop(): Promise<void>
  async getJob<T extends JobData>(jobId: string): Promise<Job<T> | undefined>
  async getJobs(filter?: { state?: JobState; type?: string }): Promise<Job[]>
  async reprocessFromDLQ(jobId: string): Promise<string | undefined>
  getMetrics(): QueueMetrics
  getLogs(filter?: { jobId?: string; level?: "info" | "error" | "warn" }): LogEntry[]
}
```

#### Storage Backend
Abstração de armazenamento com duas implementações:

- **MemoryStorage**: Para testes e desenvolvimento
- **FileStorage**: Para persistência em disco

```typescript
interface StorageBackend {
  save(key: string, value: unknown): Promise<void>
  load(key: string): Promise<unknown>
  delete(key: string): Promise<void>
  exists(key: string): Promise<boolean>
  getAllKeys(pattern: string): Promise<string[]>
  clear(): Promise<void>
}
```

#### Dead Letter Queue (DLQ)
Gerencia jobs que falharam permanentemente.

```typescript
class DeadLetterQueue {
  async add(job: Job, reason: string): Promise<void>
  async getEntries(): Promise<DeadLetterEntry[]>
  async getEntry(jobId: string): Promise<DeadLetterEntry | undefined>
  async reprocess(jobId: string): Promise<Job | undefined>
  async remove(jobId: string): Promise<boolean>
}
```

#### Observabilidade
Métricas e logging estruturado.

```typescript
class Metrics {
  recordProcessingTime(duration: number): void
  recordProcessed(): void
  recordCompleted(): void
  recordFailed(): void
  getMetrics(): QueueMetrics
}

class Logger {
  info(message: string, jobId?: string, context?: unknown): void
  error(message: string, jobId?: string, context?: unknown): void
  warn(message: string, jobId?: string, context?: unknown): void
  getLogs(filter?: { jobId?: string; level?: "info" | "error" | "warn"; since?: number }): LogEntry[]
}
```

## Ciclo de Vida do Job

```
[PENDING] → [PROCESSING] → [COMPLETED]
   ↑             ↓
   └─ [PENDING] ← [FAILED]
              ↓ (max attempts exceeded)
            [DLQ]
```

## Fluxo de Processamento

1. **Enfileiramento**: Job é adicionado com estado PENDING
2. **Processamento**: Worker é selecionado e job vai para PROCESSING
3. **Sucesso**: Job completa com estado COMPLETED e é removido da fila
4. **Falha com retry**: Job volta a PENDING com nextRetryAt definido
5. **Falha permanente**: Job é movido para DLQ após exceder maxAttempts

## Retry com Backoff Exponencial

```
delay = min(baseDelay × 2^(attempt-1), maxDelay) × jitter(0.5-1.0)
```

Exemplo com configuração padrão (baseDelay=1000ms, maxDelay=60000ms):
- Tentativa 1: ~500-1000ms
- Tentativa 2: ~500-2000ms
- Tentativa 3: ~500-4000ms

## Persistência

### MemoryStorage
- Armazena tudo em memória
- Perde dados ao parar a aplicação
- Ideal para testes e desenvolvimento

### FileStorage
- Persiste em arquivos JSON
- Recupera automaticamente ao iniciar
- Sanitiza chaves para nomes de arquivo válidos
- Mantém mapeamento de chaves sanitizadas para originárias

## Casos de Uso

### Email Queue
```typescript
interface EmailData {
  to: string;
  subject: string;
  body: string;
  [key: string]: unknown;
}

queue.registerWorker<EmailData>("send-email", async (job) => {
  await sendEmail(job.data.to, job.data.subject, job.data.body);
});

const jobId = await queue.enqueue("send-email", {
  to: "user@example.com",
  subject: "Welcome",
  body: "Welcome!"
});
```

### Data Processing
```typescript
interface DataJobData {
  dataId: string;
  userId: string;
  [key: string]: unknown;
}

queue.registerWorker<DataJobData>("process-data", async (job) => {
  const data = await fetchData(job.data.dataId);
  await processData(data);
  await saveResults(job.data.userId);
});

for (const item of items) {
  await queue.enqueue("process-data", {
    dataId: item.id,
    userId: user.id
  });
}
```

### Image Processing
```typescript
queue.registerWorker("process-image", async (job) => {
  const image = await downloadImage(job.data.url);
  const processed = await resizeImage(image);
  await uploadImage(processed);
}, { maxAttempts: 5 });
```

## Padrões e Melhores Práticas

### 1. Idempotência
```typescript
queue.registerWorker("idempotent-job", async (job) => {
  const isProcessed = await checkIfAlreadyProcessed(job.id);
  if (isProcessed) return;
  
  await performOperation(job.data);
  await markAsProcessed(job.id);
});
```

### 2. Tratamento de Erros
```typescript
queue.registerWorker("resilient-job", async (job) => {
  try {
    await riskyOperation(job.data);
  } catch (error) {
    if (error instanceof TemporaryError) {
      throw error;
    }
    
    logger.error("Unrecoverable error", error);
  }
});
```

### 3. Monitoramento
```typescript
setInterval(() => {
  const metrics = queue.getMetrics();
  console.log("Queue Status:", {
    pending: metrics.currentQueueSize,
    processed: metrics.totalProcessed,
    completed: metrics.totalCompleted,
    failed: metrics.totalFailed,
    dlq: metrics.dlqSize,
    avgTime: metrics.averageProcessingTime.toFixed(2) + "ms"
  });
}, 10000);
```

### 4. Recuperação de Falhas
```typescript
const dlqEntries = await queue.getDLQEntries();
for (const entry of dlqEntries) {
  console.log(`Falha: ${entry.reason}`);
  
  if (isRetryable(entry.job)) {
    await queue.reprocessFromDLQ(entry.job.id);
  } else {
    await queue.removeFromDLQ(entry.job.id);
  }
}
```

## Configuração Recomendada para Produção

```typescript
const queue = new JobQueue(
  new FileStorage("/var/lib/queue_storage"),
  {
    maxConcurrentWorkers: 10,
    defaultMaxAttempts: 5,
    baseRetryDelay: 2000,
    maxRetryDelay: 300000
  }
);

await queue.start();

process.on("SIGTERM", async () => {
  console.log("Encerrando queue...");
  await queue.stop();
  process.exit(0);
});
```

## Extensibilidade

### Implementar Storage Customizado
```typescript
export class DatabaseStorage implements StorageBackend {
  async save(key: string, value: unknown): Promise<void> {
    await database.insert("storage", { key, value: JSON.stringify(value) });
  }
  
  async load(key: string): Promise<unknown> {
    const row = await database.selectOne("storage", { key });
    return row ? JSON.parse(row.value) : undefined;
  }
  
  // ... implementar outros métodos
}

const queue = new JobQueue(new DatabaseStorage());
```

## Tipos Principais

```typescript
enum JobState {
  PENDING = "pending",
  PROCESSING = "processing",
  COMPLETED = "completed",
  FAILED = "failed"
}

interface Job<T extends JobData = JobData> {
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

interface QueueMetrics {
  totalProcessed: number;
  totalFailed: number;
  totalCompleted: number;
  currentQueueSize: number;
  averageProcessingTime: number;
  dlqSize: number;
}
```

## Limitações Conhecidas

- Todas as replicas de workers devem ter os mesmos workers registrados
- FileStorage não é recomendado para > 100k jobs
- MemoryStorage perde dados ao parar a aplicação
- Jobs não suportam dependências entre eles

## Performance

- Processamento: ~10k jobs/min por worker (dependendo da duração do job)
- Latência de fila: ~100ms por processamento
- Memoria: ~1KB por job em MemoryStorage
- Arquivo: ~2KB por job em FileStorage

## Segurança

- Não há autenticação entre produtor/consumidor
- Dados dos jobs são armazenados em plaintext
- Recomenda-se criptografar dados sensíveis antes de enfileirar
- Validar dados dos jobs antes de processar
