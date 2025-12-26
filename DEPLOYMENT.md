# Deployment Guide - Job Queue System

## Preparação para Produção

### 1. Dependências

```bash
npm install
npm run build
```

### 2. Variáveis de Ambiente

```env
QUEUE_STORAGE_PATH=/var/lib/app/queue_storage
QUEUE_WORKERS=10
QUEUE_MAX_ATTEMPTS=5
QUEUE_BASE_RETRY_DELAY=3000
QUEUE_MAX_RETRY_DELAY=300000
LOG_LEVEL=info
```

### 3. Configuração

```typescript
import { JobQueue, FileStorage } from './index';

const queue = new JobQueue(
  new FileStorage(process.env.QUEUE_STORAGE_PATH || './queue_storage'),
  {
    maxConcurrentWorkers: parseInt(process.env.QUEUE_WORKERS || '5'),
    defaultMaxAttempts: parseInt(process.env.QUEUE_MAX_ATTEMPTS || '3'),
    baseRetryDelay: parseInt(process.env.QUEUE_BASE_RETRY_DELAY || '1000'),
    maxRetryDelay: parseInt(process.env.QUEUE_MAX_RETRY_DELAY || '60000'),
  }
);
```

## Docker Deployment

### Dockerfile
```dockerfile
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV QUEUE_STORAGE_PATH=/data/queue_storage

VOLUME ["/data/queue_storage"]

CMD ["node", "dist/app.js"]
```

### docker-compose.yml
```yaml
version: '3.8'
services:
  queue:
    build: .
    environment:
      QUEUE_WORKERS: 10
      QUEUE_MAX_ATTEMPTS: 5
      QUEUE_STORAGE_PATH: /data/queue_storage
    volumes:
      - queue_data:/data/queue_storage
    restart: always
    healthcheck:
      test: ["CMD", "node", "-e", "require('./dist/healthcheck.js')"]
      interval: 30s
      timeout: 10s
      retries: 3

volumes:
  queue_data:
```

## Kubernetes Deployment

### deployment.yaml
```yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: job-queue
spec:
  replicas: 1
  selector:
    matchLabels:
      app: job-queue
  template:
    metadata:
      labels:
        app: job-queue
    spec:
      containers:
      - name: queue
        image: myregistry/job-queue:latest
        env:
        - name: QUEUE_WORKERS
          value: "10"
        - name: QUEUE_MAX_ATTEMPTS
          value: "5"
        - name: QUEUE_STORAGE_PATH
          value: /data/queue_storage
        volumeMounts:
        - name: queue-storage
          mountPath: /data/queue_storage
        livenessProbe:
          exec:
            command:
            - node
            - -e
            - require('./dist/healthcheck.js')
          initialDelaySeconds: 30
          periodSeconds: 10
        readinessProbe:
          exec:
            command:
            - node
            - -e
            - require('./dist/healthcheck.js')
          initialDelaySeconds: 5
          periodSeconds: 5
      volumes:
      - name: queue-storage
        persistentVolumeClaim:
          claimName: queue-storage-pvc
```

### pvc.yaml
```yaml
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: queue-storage-pvc
spec:
  accessModes:
    - ReadWriteOnce
  resources:
    requests:
      storage: 10Gi
```

## Monitoring e Alertas

### Prometheus Metrics
```typescript
import { collectQueueMetrics } from './metrics';

app.get('/metrics', (req, res) => {
  const metrics = queue.getMetrics();
  res.json(metrics);
});
```

### Health Check
```typescript
import { Probes } from './healthcheck';

app.get('/health/live', (req, res) => {
  res.json({ status: 'alive' });
});

app.get('/health/ready', (req, res) => {
  const metrics = queue.getMetrics();
  const healthy = metrics.dlqSize < 1000;
  res.status(healthy ? 200 : 503).json({ ready: healthy });
});
```

## Manutenção

### Limpeza de DLQ
```typescript
async function cleanupDLQ() {
  const entries = await queue.getDLQEntries();
  const now = Date.now();
  const maxAge = 30 * 24 * 60 * 60 * 1000; // 30 days

  for (const entry of entries) {
    if (now - entry.timestamp > maxAge) {
      await queue.removeFromDLQ(entry.job.id);
    }
  }
}

setInterval(cleanupDLQ, 24 * 60 * 60 * 1000);
```

### Backup de State
```typescript
async function backupQueueState() {
  const jobs = await queue.getJobs();
  const dlq = await queue.getDLQEntries();
  const timestamp = new Date().toISOString();

  const backup = {
    timestamp,
    jobs,
    dlq,
    metrics: queue.getMetrics(),
  };

  await fs.writeFileSync(
    `./backups/queue-${timestamp}.json`,
    JSON.stringify(backup, null, 2)
  );
}

setInterval(backupQueueState, 6 * 60 * 60 * 1000);
```

## Performance Tuning

### Para Alto Throughput
```typescript
const queue = new JobQueue(storage, {
  maxConcurrentWorkers: 20,      // Aumentar workers
  defaultMaxAttempts: 2,         // Reduzir retries
  baseRetryDelay: 500,           // Retry mais rápido
  maxRetryDelay: 30000,
});
```

### Para Alta Confiabilidade
```typescript
const queue = new JobQueue(storage, {
  maxConcurrentWorkers: 3,       // Menos concorrência
  defaultMaxAttempts: 10,        // Mais retries
  baseRetryDelay: 5000,          // Retry mais lento
  maxRetryDelay: 600000,
});
```

### Para Desenvolvimento
```typescript
const queue = new JobQueue(new MemoryStorage(), {
  maxConcurrentWorkers: 1,
  defaultMaxAttempts: 1,
  baseRetryDelay: 100,
  maxRetryDelay: 1000,
});
```

## Troubleshooting

### Queue Travada
```typescript
// Verificar jobs em PROCESSING
const processingJobs = await queue.getJobs({ state: JobState.PROCESSING });
console.log('Jobs processando:', processingJobs.length);

// Se houver jobs antigos em PROCESSING, pode haver deadlock
```

### Alto Uso de Memória
```typescript
// Limpar logs antigos
const logs = queue.getLogs({ since: Date.now() - 24 * 60 * 60 * 1000 });
console.log('Logs últimas 24h:', logs.length);

// Implementar rotação de logs em produção
```

### DLQ Crescendo Muito
```typescript
const dlq = await queue.getDLQEntries();
if (dlq.length > 10000) {
  console.warn('DLQ muito grande, investigar falhas');
  
  for (const entry of dlq) {
    console.log(`${entry.job.type}: ${entry.reason}`);
  }
}
```

## Rollback

### Recuperar Backup
```bash
# Backup
cp -r queue_storage queue_storage.bak.$(date +%s)

# Restaurar
cp -r queue_storage.bak.xxxxx queue_storage
```

### Reset Completo
```typescript
async function resetQueue() {
  const storage = new FileStorage('./queue_storage');
  await storage.clear();
  console.log('Queue resetada');
}
```

## Checklist de Deployment

- [ ] Testar com dados reais em staging
- [ ] Configurar backup automático
- [ ] Implementar monitoring
- [ ] Configurar alertas para DLQ crescendo
- [ ] Testar graceful shutdown
- [ ] Documentar runbooks
- [ ] Testar recovery procedures
- [ ] Configurar log rotation
- [ ] Testar sob carga
- [ ] Implementar health checks
- [ ] Configurar auto-scaling se aplicável
- [ ] Criar procedimento de rollback
- [ ] Treinar time de operações
- [ ] Documentar SLA esperado
