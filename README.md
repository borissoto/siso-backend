<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

NestJS 11 backend for SISO, built with Fastify, Prisma/PostgreSQL, Redis/BullMQ and MinIO. The repository is a domain-oriented scaffold for multi-tenant organizations, members, elections, documents, news, synchronization, blockchain integration, statistics and notifications.

## Project documentation

- [Architecture and scaling](./ARCHITECTURE.md)
- [API reference](./API.md)
- [Deployment, backup and recovery](./DEPLOYMENT.md)
- [Security and data-retention policy](./SECURITY.md)
- [Contributing and project structure](./CONTRIBUTING.md)

## Project setup

```bash
npm ci
```

Create a local environment file before starting the Compose stack:

```powershell
Copy-Item .env.example .env
```

The values in `.env.example` are development placeholders. Replace them before exposing any service outside a local development machine.

## Architecture

```text
src/
  config/       Zod-validated environment configuration
  common/       Shared guards, decorators, filters, pipes and interceptors
  database/     Prisma client lifecycle
  cache/        Redis client lifecycle
  queue/        BullMQ processors and worker entrypoint
  storage/      MinIO object storage integration
  modules/      Domain modules, health endpoint and Prometheus metrics
client/         Standalone Kotlin/JVM Retrofit client
prisma/         PostgreSQL schema and versioned migrations
docker/         Compose, Nginx, PgBouncer and monitoring configuration
load/k6/        Health endpoint load test
load-test/      k6 profile and report
test/e2e/       Supertest E2E tests
test/unit/      Unit tests
src/**/*.spec   Unit tests alongside their modules
```

Requests pass through Nginx to Fastify and versioned `/api/v1` routes. DTOs are validated globally; Prisma, Redis, MinIO and BullMQ are shared infrastructure providers. Compose routes PostgreSQL through PgBouncer. Prometheus scrapes `/metrics`, and Grafana provisions its datasource and dashboard.

## Authentication

`POST /api/v1/auth/register` creates an active account from `ci`, `nombreCompleto` and a password of at least 12 characters. Passwords are bcrypt-hashed; duplicate CIs return `409`. `POST /api/v1/auth/login` returns an access JWT and an opaque refresh token. Refresh tokens are stored as SHA-256 digests and rotated by `POST /api/v1/auth/refresh`. Password recovery is not available until a delivery provider is configured.

Creating an organization requires a signed-in user. The create transaction also creates its initial `Directiva` level and enrolls the creator as `PRESIDENTE`, so the creator can use tenant-scoped news and sync endpoints immediately.

## Organizations API

The organizations module provides authenticated create, update, detail, cursor-list, stats and transparency endpoints, plus public organization details and an active-authority directory. Lists use `cursor` and `limit` (default 20, maximum 100) and return `{ items, nextCursor, hasMore }`. Organization creation requires `personeriaUrl`.

`GET /api/v1/organizations/:orgId/stats` requires a valid JWT, active membership and `X-Organization-Id` matching `orgId`. It reads `mat_view_org_stats` and caches safe counters in Redis for five minutes. The view must provide `organizacion_id`, `miembros_activos`, `total_miembros`, `mandatos_vigentes`, `total_mandatos`, `documentos_publicos` and `total_documentos`; only the six aggregate counters are returned. Transparency ratios are derived from those counters. `CORS_ORIGINS` is a comma-separated list of HTTP(S) origins without paths.

## Statistics and consent API

`GET /api/v1/stats/state` returns `PagedResponse` with anonymized department aggregates and caches the full aggregate in Redis for one hour. It accepts `cursor` and `limit` (default 20, maximum 100). `mat_view_state_stats` must provide `departamento`, `total_organizaciones`, `miembros_activos`, `total_miembros`, `mandatos_vigentes`, `total_mandatos`, `documentos_publicos` and `total_documentos`. Responses only include those department and count fields; personal columns from a view are never returned or cached.

`POST /api/v1/organizations/:orgId/consent` requires a valid JWT, active tenant membership and a matching `X-Organization-Id`. It upserts that user's consent for the organization and returns `204 No Content` so personal consent data is not exposed. `nivelAgregacion` accepts `ORGANIZACION`, `DEPARTAMENTO` or `ESTADO`.

```bash
curl http://localhost:3000/api/v1/stats/state \
  -H "Authorization: Bearer $TOKEN"

curl -X POST "http://localhost:3000/api/v1/organizations/$ORG_ID/consent" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG_ID" \
  -H "Content-Type: application/json" \
  -d '{"comparte":true,"nivelAgregacion":"DEPARTAMENTO"}'
```

## Members and definitive-deregistration API

Member endpoints are scoped to `/api/v1/organizations/:orgId/members`; they require a valid JWT and `X-Organization-Id` matching `orgId`, and paginate with `cursor`/`limit`. Member creation looks up the person by CI. The deceased workflow requires an `evidencia` multipart file (10 MB maximum), records each decision in a hash-linked timeline, and queues `push-notification` jobs for active superior-level members. Approvals advance one level at a time; the member's lifecycle is updated across all organizations on approval, and the request closes at the hierarchy root.

## Sync API

`POST /api/v1/sync/changes` accepts up to 100 changes and requires a valid JWT, an active `X-Organization-Id` tenant and an authority or administrator role. The header must match `organizacionId`. Each change has an `operationId`, `entityType`, `entityId`, `operation` (`CREATE`, `UPDATE` or `DELETE`) and optional `payload`. Supported entity types are `ANUNCIO`, `DOCUMENTO` and `NOTICIA`. Each operation is applied with its `SyncQueue` record in an individual transaction; duplicate operation IDs are not reapplied, and failures are recorded as `FAILED` while later changes continue. Creates are saved as drafts and organization/author fields are assigned by the server. News updates and archives are restricted to the author or an administrator.

The POST response includes `processedOperationIds`, `failedOperationIds`, and up to 100 changes since `lastSyncTimestamp`. GET pull returns `PagedResponse<Change>` and accepts `cursor` and `limit` (default 20, maximum 100); pages can be continued with `nextCursor`:

```bash
curl -X POST http://localhost:3000/api/v1/sync/changes \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG_ID" \
  -H "Idempotency-Key: sync-batch-001" \
  -H "Content-Type: application/json" \
  -d '{
    "organizacionId": "'"$ORG_ID"'",
    "lastSyncTimestamp": "2026-01-01T00:00:00.000Z",
    "changes": [{
      "operationId": "sync-op-001",
      "entityType": "ANUNCIO",
      "entityId": "00000000-0000-4000-8000-000000000001",
      "operation": "CREATE",
      "payload": {"titulo": "Aviso", "contenido": "Contenido"}
    }]
  }'

curl "http://localhost:3000/api/v1/sync/changes?orgId=$ORG_ID&since=2026-01-01T00%3A00%3A00.000Z" \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG_ID"
```

## Blockchain anchoring API

`POST /api/v1/blockchain/anchor-batch` accepts 1–500 SHA-256 hashes, requires a valid JWT and matching active `X-Organization-Id`, and responds with `202 Accepted` after queueing the batch. The BullMQ worker submits the batch to Fabric, then updates each anchor to `CONFIRMED` with its transaction ID and block number. Failed jobs are retried and marked `FAILED` after the final attempt. Query the latest status for an organization with `GET /api/v1/blockchain/anchor/:hash`. On confirmation, the Socket.IO event `blockchain:anchored` includes the organization, `txId`, `blockNumber` and `anchorCount`.

Configure `FABRIC_CONNECTION_PROFILE_PATH`, `FABRIC_WALLET_PATH`, `FABRIC_IDENTITY`, `FABRIC_CHANNEL` and `FABRIC_CHAINCODE` for a real network. In development, when Fabric is unavailable before submitting a transaction, the service logs a warning and returns a mock transaction; production never uses this fallback. The chaincode `anchorBatch` function must return JSON containing its transaction ID (`{"txId":"..."}`); it may include `blockNumber`, otherwise the service waits for the corresponding committed block event.

```bash
curl -X POST http://localhost:3000/api/v1/blockchain/anchor-batch \
  -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG_ID" \
  -H "Content-Type: application/json" \
  -d '{
    "hashes": [{
      "hash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "hashAnterior": null,
      "organizacionId": "'"$ORG_ID"'",
      "entidad": "DOCUMENTO",
      "entidadId": "document-001"
    }]
  }'
```

## Notifications and background queues

The Socket.IO namespace `/notifications` authenticates with `handshake.auth.token` (not a query-string token). It joins `user:{userId}` only for active users and joins `org:{orgId}` only after checking active membership. Client auth payloads may include `orgId`; the connection is closed when the JWT expires. `NotificationsGateway.emitToUser()` and `emitToOrg()` publish to those rooms. The Redis Socket.IO adapter shares rooms and events across API instances.

Set `FCM_SERVICE_ACCOUNT_JSON` to the service-account JSON file path for Firebase Admin. Keep that file out of source control and make it available to both API and worker containers. The existing singular `push-notification` queue is retained for producers; `push-notifications` is also registered. Organization notifications are fanned out into per-user jobs, and expired registration tokens are cleared.

Authenticated clients register the current device token with `POST /api/v1/users/fcm-token` using `{"token":"<FCM registration token>"}`; the endpoint updates only the authenticated active user's token and returns `204`. FCM messages carry title/body as data for Android (high priority) so `SisoFcmService` can display mandato, compromiso, noticia, resultado and fallecimiento notifications with category-specific channels; APNs and Web Push receive their platform notification payloads. The service retains refreshed tokens locally for retry after sign-in. Android apps must initialize `SisoFcmService` with the authenticated `SisoApiService`, configure Firebase Messaging, and request `POST_NOTIFICATIONS` permission on Android 13+.

BullMQ registers `media-upload`, `push-notification`, `push-notifications`, `blockchain-anchor`, `backups` and `cron` queues. The media processor copies a staged object from `staging/media/` to its final key. Backup jobs copy from `staging/backups/` to `backups/` and require `x-amz-meta-siso-encryption: aes-256-gcm` on the source; backup creation, key management and retention must be provided by the deployment. Schedules use UTC: materialized-view refresh hourly, expired refresh-token/password-reset cleanup daily at 03:00, and an audit-pruning placeholder weekly. Audit deletion is intentionally disabled until a retention policy is approved.

`/metrics` exposes default process metrics, HTTP duration/request counters, active PostgreSQL connections, Redis hit ratio and BullMQ queue counts. Compose already provisions Prometheus and Grafana; the dashboard includes queue sizes.

## Kotlin Retrofit client

The standalone client in `client/` exposes the backend's HTTP routes through `SisoApiService`. List endpoints use `cursor` and `limit` (default 20) and return `PagedResponse<T>`. `MediaUploadManager` reports upload progress as a `Flow`, uses multipart below 5 MiB and chunked requests at or above 5 MiB, and compresses images/videos before upload. Its `/api/v1/documents/upload` and `/api/v1/documents/{uploadId}` routes are currently a client-side contract only; the backend has no generic document upload controller yet. Video compression requires `ffmpeg` and `ffprobe` on the client runtime. The `client/android-news` module adds the Paging 3 + Room news repository and FCM message bridge, while keeping the main Retrofit/media/WebSocket client as JVM code. `WebSocketClient` connects to the authenticated `/notifications` Socket.IO namespace and falls back to FCM events when disconnected. Build the JVM client from `client/` with `gradle build`; see [client/README.md](./client/README.md) for setup details.

## Run locally

Start the complete stack, including database migrations:

```bash
docker compose --env-file .env -f docker/docker-compose.yml up --build
```

The API is published directly at `http://localhost:3000` and through Nginx at `http://localhost` (port 80). Swagger is at `http://localhost:3000/api/docs`, with its JSON at `http://localhost:3000/api/docs-json`; liveness is `http://localhost:3000/health/live`. Grafana is at `http://localhost:3001`; Prometheus is at `http://localhost:9090`; MinIO's console is at `http://localhost:9001`.

To run outside Docker, start PostgreSQL and Redis locally, set `DATABASE_URL`, `REDIS_URL`, and `JWT_SECRET` in `.env`, then run `npm run prisma:generate`, `npm run prisma:deploy`, and `npm run start:dev`.

Run the load check against the Compose stack with `k6 run load/k6/health.js`.

## Compile and run the project

```bash
# development
$ npm run start

# watch mode
$ npm run start:dev

# production mode
$ npm run start:prod
```

## Run tests

```bash
# unit tests
$ npm run test
# end-to-end tests
$ npm run test:e2e

# test coverage
$ npm run test:cov
```

The default Supertest E2E exercises registration and bcrypt verification, creates an organization, syncs news, pulls on a second device, then creates an election and casts an idempotent vote. It checks the stored vote and receipt hashes and verifies replay with the same `Idempotency-Key` does not create another vote. For the same flow against Compose PostgreSQL and Redis, start the stack and enable the opt-in suite:

```powershell
docker compose --env-file .env -f docker/docker-compose.yml up -d
$env:SISO_DOCKER_E2E = "true"
npm run test:e2e
```

Unset `$env:SISO_DOCKER_E2E` to return to the isolated default suite. Android instrumentation verifies that registration stays encrypted until sync and that an urgent offline vote is sent before normal queued votes with its stable `Idempotency-Key`; it measures sync against a five-second limit and replays the same vote to verify the receipt hash. Its real-backend tests are enabled by passing the API base URL; for an Android emulator and the Compose API published on host port 3000:

```powershell
gradle -p client/android-news connectedAndroidTest -PsisoApiBaseUrl=http://10.0.2.2:3000/
```

The `10.0.2.2` host alias applies to the standard Android emulator; use a reachable HTTPS URL or the host's LAN address for other devices. The debug test manifest permits cleartext HTTP for this local test only. Run `npm run test:e2e` with `$env:SISO_DOCKER_E2E = "true"` as well to verify the stored vote hashes and idempotent replay against Compose PostgreSQL.

The deceased-member instrumentation test uses the same `-PsisoApiBaseUrl` argument. Against a disposable backend, it creates two organizations and a nested authority hierarchy, adds one member to both organizations, submits and approves a death request at both superior levels, verifies the member's final state and notification hash chain, then confirms voting is rejected with HTTP 410 in both organizations. An organization president can create a direct child of an existing level with `POST /api/v1/organizations/{orgId}/levels`; the parent must belong to that organization.

## Local k6 load test

The local k6 script provisions 100 test users and 10 organizations, then runs read (80%), write (15%) and critical vote (5%) workloads at up to 5,000 VUs. It checks latency/failure thresholds and samples app-process CPU, total active database connections across app instances, and Redis cache hit ratio from local Prometheus during the ten-minute 5,000-VU plateau.

Run against a disposable Compose stack; the default URL `http://127.0.0.1:3000` targets the published app service directly. Nginx port 80 has a 10 requests/second per-IP limit and is not suitable for this single-host 5,000-VU profile.

```powershell
docker compose --env-file .env -f docker/docker-compose.yml up -d --wait
k6 run --out json=load-test/report.json load-test/k6-script.js
```

The script writes an HTML summary to `load-test/report.html`; raw k6 output goes to `load-test/report.json`. See [load-test/REPORT.md](./load-test/REPORT.md) for thresholds, resource metric definitions, execution status and known prerequisites. The stats scenario requires `mat_view_org_stats` to exist and contain rows for the generated organizations.

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ npm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
