# Arquitectura

## Vista de componentes

El cliente Android/JVM puede trabajar offline y sincroniza con la API cuando recupera conectividad. El backend es NestJS 11 sobre Fastify; PostgreSQL conserva el estado de negocio, Redis coordina caché/colas/WebSockets, MinIO almacena objetos y Fabric ancla hashes cuando está configurado.

```mermaid
flowchart LR
    Client["App / cliente SISO"]
    Edge["Nginx o balanceador"]
    API["NestJS 11 + Fastify<br/>app, app-2, app-3"]
    Pool["PgBouncer<br/>transaction pooling"]
    Primary[("PostgreSQL primary")]
    Replica[("PostgreSQL streaming replica")]
    Redis[("Redis compartido")]
    Bull["BullMQ queues"]
    Worker["Proceso bullmq-worker"]
    MinIO[("MinIO / object storage")]
    Fabric["Hyperledger Fabric"]
    Prom["Prometheus"]
    Grafana["Grafana"]

    Client --> Edge --> API
    API -->|"lecturas/escrituras transaccionales"| Pool --> Primary
    Primary -->|"WAL streaming"| Replica
    API -->|"DATABASE_READ_URL: resultados electorales"| Replica
    API -->|"cache, idempotencia, Socket.IO adapter"| Redis
    API -->|"enqueue"| Bull
    Bull --> Worker
    Worker --> Redis
    API --> MinIO
    Worker --> MinIO
    Worker -->|"blockchain-anchor"| Fabric
    Prom -->|"scrape /metrics"| API
    Prom -->|"exporters"| Primary
    Prom -->|"redis-exporter"| Redis
    Grafana --> Prom
```

En Compose, Nginx usa `least_conn` sobre tres servicios NestJS estáticos (`app`, `app-2`, `app-3`). La API publica el puerto 3000; Nginx publica el 80. PostgreSQL publica 5432 y PgBouncer 6432. Redis y los servicios internos no publican puertos al host. Prometheus, Grafana y la consola MinIO publican 9090, 3001 y 9001 respectivamente.

### Componentes y límites

| Componente | Responsabilidad |
|---|---|
| `src/main.ts` | Fastify, prefijo/versionado HTTP, CORS, Helmet, validación, filtros, Swagger y shutdown hooks. |
| `src/modules/` | Módulos de autenticación, usuarios, organizaciones, miembros, elecciones, noticias, sync, estadísticas, blockchain, notificaciones, salud y documentos. |
| `src/database/` | Prisma Client y conexión a PostgreSQL. |
| `src/cache/` | Cliente Redis y adapter Redis para Socket.IO. Redis también aloja BullMQ e idempotencia. |
| `src/storage/` | Cliente MinIO para medios y evidencia. |
| `src/queue/` | Definición de colas, processors y el entrypoint `worker.ts`. |
| `prisma/` | Esquema y migraciones incrementales. |
| `docker/` | Compose, Dockerfile, Nginx, PgBouncer, Prometheus y provisioning de Grafana. |
| `client/` | Cliente Kotlin/Retrofit y módulo Android para Paging/Room/FCM. |
| `test/` y `src/**/*.spec.ts` | Pruebas E2E y unitarias/de servicio junto al código. |
| `load/k6/`, `load-test/` | Prueba k6 básica de salud y perfil k6 de carga, respectivamente. |

`src/modules/documents/` existe como límite de módulo, pero no expone actualmente un controlador HTTP de documentos. Las rutas `/api/v1/documents/*` mencionadas por el cliente Android son un contrato del cliente, no endpoints disponibles del backend.

## Flujo de sincronización delta

```mermaid
sequenceDiagram
    participant App as Cliente offline
    participant API as SyncController / SyncService
    participant Redis
    participant DB as PostgreSQL / SyncQueue

    App->>API: POST /api/v1/sync/changes<br/>Bearer + X-Organization-Id + Idempotency-Key
    API->>API: JWT, membership, tenant/org y rol
    API->>Redis: buscar/lock de idempotencia HTTP
    loop Cada Change
        API->>DB: transacción individual
        DB->>DB: comprobar operationId único
        alt operación nueva y válida
            DB->>DB: aplicar entidad + SyncQueue=PROCESSED
        else duplicada o inválida
            DB->>DB: rollback; registrar FAILED fuera de esa transacción
        end
    end
    API->>DB: pull PROCESSED desde lastSyncTimestamp
    API-->>App: processedOperationIds, failedOperationIds,<br/>changes, nextCursor, hasMore
    App->>API: GET /api/v1/sync/changes?orgId&since&cursor
    API->>DB: pull keyset por createdAt e id
    API-->>App: items, nextCursor, hasMore
```

- El tenant activo se toma del membership resuelto por `TenantGuard`; `organizacionId`/`orgId` del cuerpo o query debe coincidir con `X-Organization-Id`.
- Cada `operationId` es único en `SyncQueue`. La operación de entidad y la fila `PROCESSED` se confirman en una misma transacción; si falla, la transacción revierte y se registra `FAILED` por separado para continuar con los siguientes cambios.
- Las entidades aceptadas son `ANUNCIO`, `DOCUMENTO` y `NOTICIA`; las operaciones son `CREATE`, `UPDATE` y `DELETE`. Un pull solo devuelve operaciones `PROCESSED`, ordenadas por `createdAt, id`; `since` es inclusivo. `limit` admite hasta 100 registros.
- El `Idempotency-Key` HTTP protege la respuesta del lote en Redis durante 24 horas. Es distinto del `operationId`, que es la clave idempotente persistida en PostgreSQL. Reutilizar la misma clave HTTP con un cuerpo distinto devuelve conflicto.
- El cliente debería persistir cada página y su cursor en una transacción local antes de avanzar el checkpoint. Si el guardado local falla, volver a solicitar la página no pierde cambios.

## Persistencia, particionamiento y caché

### Estado actual

El particionamiento actual es **lógico por organización**, no particionamiento físico de PostgreSQL: las tablas de dominio llevan `organizacionId`, las consultas tenant deben filtrar por ese valor y hay índices compuestos para rutas calientes. Por ejemplo, `Miembro(organizacionId, estadoVida)`, `Auditoria(organizacionId, createdAt)`, `SyncQueue(organizacionId, createdAt, id)` y `BlockchainAnchor(organizacionId, hash, createdAt, id)`. También hay restricciones únicas para membership, votos e `operationId`.

No hay `PARTITION BY` ni migraciones de sharding. Mantener el esquema compartido es la opción inicial: simplifica transacciones entre miembros, votos, auditoría y cascadas entre organizaciones. No se debe inferir aislamiento físico por el hecho de que los registros tengan `organizacionId`.

### Evolución de particiones

1. Medir crecimiento por tabla, tamaño de índices, bloat, latencia y consultas con `EXPLAIN (ANALYZE, BUFFERS)` antes de particionar.
2. Optimizar filtros tenant, cursores, índices compuestos, pool y consultas; particionar no sustituye índices ni elimina full scans.
3. Si una tabla append-only de alto volumen se convierte en el cuello de botella, evaluar particiones por tiempo (por ejemplo, mes de `createdAt`) para `Auditoria` o `SyncQueue`. Definir creación anticipada de particiones, consultas que incluyan el rango temporal, índices por partición y mantenimiento/backup.
4. PostgreSQL exige que las claves únicas de una tabla particionada incluyan la clave de partición. Antes de particionar `SyncQueue`, preservar la unicidad global de `operationId` con una tabla de registro no particionada o un diseño equivalente; no debilitar idempotencia.
5. Auditoría y cadenas/hash de fallecimientos son registros de integridad: particionar no autoriza a eliminar particiones. La retención debe aprobarse antes de cualquier eliminación.

### Caché

Redis es compartido entre instancias y cumple funciones distintas:

| Datos | Clave/uso | TTL |
|---|---|---:|
| Feed y estado de noticias | `news:feed:*`, `news:state` | 5 min |
| Estadísticas por organización | `organizations:{id}:stats` | 5 min |
| Agregados estatales | `stats:state:departments` | 1 h |
| Respuesta de idempotencia HTTP | `idempotency:v1:*` | 24 h |
| BullMQ / WebSockets | Jobs, locks y adapter | Retención propia de cola/conexión |

Los cambios de noticias invalidan las claves correspondientes. La caché no es la fuente de verdad: PostgreSQL y MinIO conservan el estado autoritativo. En producción, separar Redis de colas del Redis de caché es una opción si la política de memoria/evicción o el patrón de fallo de una caché no debe poner jobs en riesgo.

**Prerrequisito pendiente:** `OrganizationsService` y `StatsService` consultan `mat_view_org_stats` y `mat_view_state_stats`, y el cron las refresca cada hora, pero las migraciones versionadas actuales no las crean. Provisionar las vistas y sus índices como migración antes de usar estadísticas o habilitar el refresco.

## Escalado horizontal

### N instancias NestJS

1. Construir una imagen inmutable y ejecutar `N` instancias stateless detrás de un balanceador que haga health checks y termine TLS. Todas usan la misma configuración y secretos; no guardar sesiones, locks ni estado de usuario en memoria local.
2. Redis debe ser compartido por todas las instancias para caché, idempotencia, Socket.IO y BullMQ. Para Socket.IO, el proxy debe permitir WebSocket upgrades; si se conserva long-polling, configurar sticky sessions además del adapter.
3. Mantener migraciones Prisma como una tarea de release única antes de desplegar instancias nuevas, no como una migración concurrente por réplica.
4. La topología Compose actual enumera `app`, `app-2`, `app-3` y el upstream Nginx estático. No admite crecimiento seguro a N con `--scale` sin cambiar el descubrimiento/balanceador; para N variable usar ECS, Kubernetes, App Platform o un LB con service discovery.
5. Revisar la separación de workers: `QueueModule` registra processors y se importa desde `AppModule`; `NODE_ROLE` actualmente no desactiva esos processors en las instancias API. Además existe `bullmq-worker`. Antes de asumir que solo los workers dedicados consumen jobs, gatear la carga de processors por rol y probar el despliegue. Los jobs deben seguir siendo idempotentes al aumentar consumers.

### Réplicas de lectura

Compose configura una réplica PostgreSQL en streaming y `.env.example` define `DATABASE_READ_URL`. El código usa esa conexión **solo para resultados electorales** (`GET /api/v1/elections/:id/results`); las escrituras y el resto de lecturas usan `DATABASE_URL` por PgBouncer. Añadir réplicas requiere dirigir explícitamente lecturas seguras a ellas, monitorizar replication lag y conservar lecturas de read-after-write en el primario. No enrutar votos, cierres electorales ni validaciones de autorización a una réplica atrasada.

### Cuándo considerar sharding por organización

No shardear solo por alcanzar un número de organizaciones. Primero agotar optimización SQL/índices, PgBouncer, escalado vertical, capacidad de almacenamiento/IOPS y réplicas de lectura. Evaluar shards cuando un primario siga siendo el límite sostenido (CPU, IOPS, espacio, conexiones o p95 de BD) después de esas medidas, o cuando un tenant grande necesite aislamiento/SLO propio.

El sharding requeriría un directorio autoritativo `organizacionId → shard`, migración verificada con corte controlado, routing de cada request/job, manejo de reintentos/idempotencia entre shards y un plan para operaciones globales. Diseñar los IDs e índices para mantener `organizacionId` en cada operación; las consultas agregadas globales pasarían a ser una capa analítica aparte.
