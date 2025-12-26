# Job Queue System

Sistema robusto e escalável de fila de processamento assíncrono implementado em TypeScript.

## Recursos

- **Fila Desacoplada**: Produtor e consumidor completamente separados
- **Processamento Assíncrono**: Workers concorrentes e configuráveis
- **Múltiplos Tipos de Job**: Registre diferentes processadores para diferentes tipos
- **Controle de Estado**: pending → processing → completed/failed
- **Retry Automático**: Backoff exponencial com limite configurável
- **Dead Letter Queue**: Gerenciamento de jobs que falharam permanentemente
- **Persistência**: Suporte a memory ou file storage
- **Observabilidade**: Métricas, logs estruturados e rastreamento de erros
- **Determinístico**: Sem dependências externas de filas
- **Tipagem Forte**: TypeScript com genéricos completos

## Instalação

```bash
npm install
npm run build
```

## Estrutura

```
src/
  ├── types.ts              # Tipos e interfaces
  ├── storage.ts            # MemoryStorage e FileStorage
  ├── queue.ts              # Classe principal JobQueue
  ├── dlq.ts                # Dead Letter Queue
  ├── observability.ts      # Metrics e Logger
  ├── index.ts              # Exports principais
  ├── examples/
  │   └── index.ts          # Exemplos de uso
  └── tests/
      └── index.ts          # Suite de testes
```

## Uso Básico

### Criar e Configurar a Fila

```typescript
import { JobQueue, MemoryStorage } from './index';

const storage = new MemoryStorage();
const queue = new JobQueue(storage, {
  maxConcurrentWorkers: 5,
  defaultMaxAttempts: 3,
  baseRetryDelay: 1000,
  maxRetryDelay: 60000,
});
```

### Registrar Workers

```typescript
interface EmailData {
  to: string;
  subject: string;
  body: string;
}

queue.registerWorker<EmailData>('send-email', async (job) => {
  console.log(`Enviando email para ${job.data.to}`);
  // Lógica de envio de email
  await sendEmail(job.data);
});
```

### Enfileirar Jobs

```typescript
const jobId = await queue.enqueue('send-email', {
  to: 'user@example.com',
  subject: 'Bem-vindo',
  body: 'Bem-vindo ao nosso serviço!',
}, {
  maxAttempts: 5
});
```

### Iniciar e Parar a Fila

```typescript
await queue.start();

// ... processar jobs ...

await queue.stop();
```

## Funcionalidades Avançadas

### Dead Letter Queue

Jobs que excedem o limite de tentativas são automaticamente movidos para a DLQ.

```typescript
const dlqEntries = await queue.getDLQEntries();

for (const entry of dlqEntries) {
  console.log(`Job ${entry.job.id} falhou: ${entry.reason}`);
}

// Reprocessar um job da DLQ
await queue.reprocessFromDLQ(jobId);

// Remover um job da DLQ
await queue.removeFromDLQ(jobId);
```

### Persistência

A fila salva automaticamente o estado, permitindo retomada após restart.

#### Memory Storage (para testes)

```typescript
const storage = new MemoryStorage();
```

#### File Storage (para produção)

```typescript
import { FileStorage } from './index';

const storage = new FileStorage('./queue_storage');
```

### Observabilidade

#### Métricas

```typescript
const metrics = queue.getMetrics();
console.log(metrics);
// {
//   totalProcessed: 100,
//   totalCompleted: 98,
//   totalFailed: 2,
//   currentQueueSize: 5,
//   averageProcessingTime: 245.5,
//   dlqSize: 2
// }
```

#### Logs

```typescript
const logs = queue.getLogs({
  jobId: 'job_123',
  level: 'error',
});

const allLogs = queue.getLogs();
```

## Configuração

### QueueConfig

```typescript
interface QueueConfig {
  maxConcurrentWorkers: number;    // Default: 5
  defaultMaxAttempts: number;      // Default: 3
  baseRetryDelay: number;          // Default: 1000ms
  maxRetryDelay: number;           // Default: 60000ms
}
```

### Retry com Backoff Exponencial

A fila implementa backoff exponencial com jitter:

```
delay = min(baseDelay * 2^(attempt-1), maxDelay) * (0.5 + random)
```

Exemplo com baseDelay=1000ms:
- Attempt 1: ~500-1000ms
- Attempt 2: ~500-2000ms
- Attempt 3: ~500-4000ms

## Estados de Job

- **PENDING**: Aguardando processamento
- **PROCESSING**: Em processamento por um worker
- **COMPLETED**: Processamento bem-sucedido
- **FAILED**: Excedeu limite de tentativas

## Testes

Executar suite de testes:

```bash
npm run test
```

Testes cobrem:
- Enfileiramento e processamento básico
- Processamento concorrente
- Retry com backoff exponencial
- Dead Letter Queue
- Persistência em arquivo
- Métricas e logging
- Múltiplos tipos de job
- Tratamento de erros e recuperação

## Exemplos

Ver `src/examples/index.ts` para exemplos completos:

- Uso com Memory Storage
- Uso com File Storage
- Tratamento de erros e retry
- Recuperação de jobs da DLQ

Executar exemplos:

```bash
npm run build
node dist/examples/index.js
```

## Padrões de Idempotência

Para garantir idempotência em jobs que podem ser reprocessados:

```typescript
queue.registerWorker('idempotent-job', async (job) => {
  // Verificar se já foi processado usando um identificador único
  const processed = await checkIfProcessed(job.id);
  if (processed) {
    return; // Pular processamento
  }

  // Realizar operação
  await performOperation(job.data);

  // Marcar como processado
  await markAsProcessed(job.id);
});
```

## Considerar para Produção

1. Implementar storage com banco de dados (PostgreSQL, MongoDB, etc.)
2. Adicionar métricas de prometheus
3. Implementar health checks
4. Configurar alertas para DLQ
5. Implementar circuit breaker para workers
6. Adicionar testes de carga
7. Considerar separar workers em processos diferentes
8. Implementar políticas de retenção de logs

## Licença

MIT
