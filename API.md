# API Reference

> Snapshot de operaciones producido por `SwaggerModule.createDocument()` el 2026-12-09. El endpoint de origen es [`http://localhost:3000/api/docs-json`](http://localhost:3000/api/docs-json); en este entorno no había servidor escuchando. Para obtener el inventario estático se recorrieron los metadatos de rutas Swagger del módulo Nest. Los esquemas DTO no aparecieron expandidos en ese documento, por lo que la sección de request se contrastó con los DTO y validaciones del código.

Base local de la API: `http://localhost:3000`. La mayoría de rutas de negocio están bajo `/api/v1`; las sondas de salud se excluyen del prefijo. `GET /metrics` y Socket.IO no forman parte del OpenAPI HTTP.

## Operaciones HTTP

### Autenticación

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| POST | `/api/v1/auth/login` | `AuthController_login_v1` | 200 |
| POST | `/api/v1/auth/refresh` | `AuthController_refresh_v1` | 200 |
| POST | `/api/v1/auth/register` | `AuthController_register_v1` | 201 |

### Usuarios

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| POST | `/api/v1/users/fcm-token` | `UsersController_registerFcmToken_v1` | 204 |

### Organizaciones y miembros

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| GET | `/api/v1/organizations` | `OrganizationsController_findAll_v1` | 200 |
| POST | `/api/v1/organizations` | `OrganizationsController_create_v1` | 201 |
| GET | `/api/v1/organizations/{id}` | `OrganizationsController_findOne_v1` | 200 |
| PUT | `/api/v1/organizations/{id}` | `OrganizationsController_update_v1` | 200 |
| GET | `/api/v1/organizations/{id}/directory` | `OrganizationsController_getDirectory_v1` | 200 |
| GET | `/api/v1/organizations/{id}/public` | `OrganizationsController_findPublic_v1` | 200 |
| GET | `/api/v1/organizations/{id}/transparency` | `OrganizationsController_getTransparency_v1` | 200 |
| POST | `/api/v1/organizations/{orgId}/consent` | `StatsConsentController_setConsent_v1` | 204 |
| POST | `/api/v1/organizations/{orgId}/elections` | `OrganizationElectionsController_create_v1` | 201 |
| POST | `/api/v1/organizations/{orgId}/levels` | `OrganizationsController_createChildLevel_v1` | 201 |
| GET | `/api/v1/organizations/{orgId}/members` | `MembersController_findAll_v1` | 200 |
| POST | `/api/v1/organizations/{orgId}/members` | `MembersController_create_v1` | 201 |
| DELETE | `/api/v1/organizations/{orgId}/members/{id}` | `MembersController_softDelete_v1` | 200 |
| GET | `/api/v1/organizations/{orgId}/members/{id}` | `MembersController_findOne_v1` | 200 |
| PATCH | `/api/v1/organizations/{orgId}/members/{id}` | `MembersController_update_v1` | 200 |
| POST | `/api/v1/organizations/{orgId}/members/{memberId}/deceased` | `MemberDeceasedController_requestDeceased_v1` | 201 |
| POST | `/api/v1/organizations/{orgId}/news` | `OrganizationNewsController_create_v1` | 201 |
| GET | `/api/v1/organizations/{orgId}/stats` | `OrganizationsController_getStats_v1` | 200 |

### Bajas definitivas

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| POST | `/api/v1/bajas/{id}/approve` | `BajasController_approve_v1` | 201 |
| GET | `/api/v1/bajas/{id}/history` | `BajasController_history_v1` | 200 |
| POST | `/api/v1/bajas/{id}/reject` | `BajasController_rejectWithReason_v1` | 201 |

### Elecciones

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| POST | `/api/v1/elections/{id}/close` | `ElectionsController_close_v1` | 201 |
| POST | `/api/v1/elections/{id}/convocation` | `ElectionsController_createConvocation_v1` | 201 |
| GET | `/api/v1/elections/{id}/results` | `ElectionsController_results_v1` | 200 |
| POST | `/api/v1/elections/{id}/tables` | `ElectionsController_openTable_v1` | 201 |
| POST | `/api/v1/elections/{id}/votes` | `ElectionsController_vote_v1` | 201 |

### Noticias

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| GET | `/api/v1/news` | `NewsController_findAll_v1` | 200 |
| GET | `/api/v1/news/{id}` | `NewsController_findOne_v1` | 200 |
| PUT | `/api/v1/news/{id}` | `NewsController_update_v1` | 200 |
| POST | `/api/v1/news/{id}/archive` | `NewsController_archive_v1` | 201 |
| POST | `/api/v1/news/{id}/reaction` | `NewsController_react_v1` | 201 |
| GET | `/api/v1/news/{id}/reactions` | `NewsController_getReactions_v1` | 200 |
| DELETE | `/api/v1/news/{id}/save` | `NewsController_unsave_v1` | 200 |
| POST | `/api/v1/news/{id}/save` | `NewsController_save_v1` | 201 |
| POST | `/api/v1/news/read-batch` | `NewsController_readBatch_v1` | 201 |
| GET | `/api/v1/news/search` | `NewsController_search_v1` | 200 |

### Sincronización delta

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| GET | `/api/v1/sync/changes` | `SyncController_getChanges_v1` | 200 |
| POST | `/api/v1/sync/changes` | `SyncController_applyChanges_v1` | 200 |

### Blockchain

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| POST | `/api/v1/blockchain/anchor-batch` | `BlockchainController_anchorBatch_v1` | 202 |
| GET | `/api/v1/blockchain/anchor/{hash}` | `BlockchainController_getAnchorStatus_v1` | 200 |

### Estadísticas

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| GET | `/api/v1/stats/state` | `StatsController_getStateStats_v1` | 200 |

### Salud

| Método | Ruta | Operation ID Swagger | Éxito |
|---|---|---|---:|
| GET | `/api/health` | `HealthController_getHealth` | 200 |
| GET | `/health/live` | `HealthController_getLiveness` | 200 |
| GET | `/health/ready` | `HealthController_getReadiness` | 200 |

## Autenticación y tenant

Salvo registro/login/refresh, los dos endpoints públicos de organización (`/public` y `/directory`) y salud, las operaciones requieren `Authorization: Bearer <accessToken>`. El OpenAPI declara el esquema Bearer; las reglas efectivas se aplican mediante guards globales.

Las rutas tenant-scoped requieren `X-Organization-Id: <UUID>` y comprueban membership activo. Si también hay `orgId` en la ruta, debe coincidir con el header. El header no es obligatorio en rutas que no declaran `@RequireTenant()`; para esas rutas se aplica el JWT/global guard, no se debe inferir aislamiento tenant adicional.

`POST /api/v1/elections/{id}/votes` y `POST /api/v1/sync/changes` requieren `Idempotency-Key` (máximo 200 caracteres). Reutilizar la clave con el mismo body reproduce la respuesta guardada; cambiar el body da `409 Conflict`.

## Query parameters y paginación

| Ruta | Parámetros |
|---|---|
| `GET /api/v1/organizations` | `cursor` UUID opcional, `limit` 1–100 (default 20). |
| `GET /api/v1/organizations/{id}/directory` | `cursor` UUID opcional, `limit` 1–100 (default 20). |
| `GET /api/v1/organizations/{orgId}/members` | `cursor` UUID opcional, `limit` 1–100 (default 20), `estadoVida` (default `ACTIVO`). |
| `GET /api/v1/news` | `cursor` UUID, `limit` 1–50 (default 20), `tipo`, `categoria`, `organizacionId` UUID, `q`. `organizacionId`, si se indica, debe ser el tenant autenticado. |
| `GET /api/v1/news/search` | Los filtros de noticias; `q` es obligatorio. |
| `GET /api/v1/sync/changes` | `orgId`, `since` ISO date-time, `cursor` opcional, `limit` 1–100 (default 20). |
| `GET /api/v1/stats/state` | `cursor` es el nombre de departamento, `limit` 1–100 (default 20). |

Las listas paginadas devuelven `{ "items": [], "nextCursor": null, "hasMore": false }`. Para continuar, enviar `nextCursor` como el cursor siguiente. Sync POST es una excepción: incluye `changes` en su respuesta junto a `nextCursor` y `hasMore`.

## Request bodies

Los nombres y validaciones siguientes proceden de los DTO/controladores actuales. Las rutas de creación de noticia y solicitud de fallecimiento leen el body directamente desde Fastify; por eso Swagger no genera un `requestBody` para ellas en este snapshot.

| DTO / operación | Campos |
|---|---|
| `RegisterDto` | `ci` (3–32), `nombreCompleto` (2–120), `password` (12–128; bcrypt admite hasta 72 bytes UTF-8). |
| `LoginDto` | `ci`, `password`. Responde `{ accessToken, refreshToken }`; el refresh token rota y vence a los 30 días. |
| `RefreshTokenDto` | `refreshToken`. |
| `RegisterFcmTokenDto` | `token` no vacío, máximo 4096. Respuesta `204`. |
| `CreateOrganizationDto` | Requeridos: `nombre`, `sigla`, `tipo`, `departamento`, `municipio`, `personeriaUrl`, `estatutoUrl`, `reglamentoUrl`; `estado` opcional (`BORRADOR` o `ACTIVA`). |
| `UpdateOrganizationDto` | Cualquier subconjunto no vacío de los campos de organización anteriores. |
| `CreateLevelDto` | `padreId` UUID, `nombreLocal` (máx. 100), `tipo` (máx. 80). Solo el presidente puede crear un nivel hijo dentro de su organización. |
| `CreateMemberDto` | `ci`, `nivelId` UUID, `rol`, `audioConsentimientoUrl`. La CI debe corresponder a una cuenta existente. |
| `UpdateMemberDto` | Subconjunto no vacío de `nivelId` UUID, `rol`, `audioConsentimientoUrl`. |
| Solicitud de fallecimiento | Multipart con un único archivo obligatorio en `evidencia`, máximo 10 MiB. |
| `RejectDeathDto` | `motivo` no vacío. |
| `CreateElectionDto` | `nombre` (2–200), `fechaInicio` opcional ISO date-time. |
| `CreateConvocationDto` | `titulo` (2–200), `candidatos` (1–100 strings no vacíos y sin duplicados), `fechaLimite` opcional ISO date-time. |
| `OpenElectionTableDto` | `nombre` (1–120), `nivelId` UUID opcional. |
| `CastVoteDto` | `mesaId` UUID, `candidatoId` (1–128). |
| `CloseElectionDto` | `nivelId` UUID opcional. Los resultados se consultan después del cierre. |
| Creación de noticia | JSON o multipart: `tipo` (2–40), `titulo` (2–240), `contenido` (1–50000), `categoria` (1–80), `urgente` boolean opcional. Multipart puede incluir un archivo por campo `audioUrl`, `fotoUrl` o `videoUrl`. |
| `UpdateNewsDto` | Subconjunto no vacío de `tipo`, `titulo`, `contenido`, `categoria`, `urgente`; la edición requiere autor o administrador. El DTO acepta `urgente`, pero la implementación actual no persiste ese campo en updates. |
| `NewsReactionDto` | `tipo`: `👍`, `❤️` o `👎`. |
| `ReadBatchDto` | `noticiaIds`: 1–500 UUIDs. |
| `DeltaSyncRequestDto` | `organizacionId`, `lastSyncTimestamp` ISO date-time, `changes` (máx. 100). Cada cambio tiene `operationId`, `entityType`, `entityId`, `operation` y `payload` opcional. |
| `AnchorBatchDto` | `hashes`: 1–500 elementos `{ hash, hashAnterior?, organizacionId, entidad, entidadId }`; `hash` debe ser SHA-256 hexadecimal de 64 caracteres. |
| `SetStatisticsConsentDto` | `comparte` boolean, `nivelAgregacion` (`ORGANIZACION`, `DEPARTAMENTO` o `ESTADO`). Respuesta `204`. |

### Contrato delta sync

`entityType` acepta `ANUNCIO`, `DOCUMENTO` o `NOTICIA`; `operation` acepta `CREATE`, `UPDATE` o `DELETE`. Los payloads se validan por tipo y no aceptan claves ajenas:

- `ANUNCIO`: create requiere `titulo`, `contenido`; update acepta esos campos.
- `DOCUMENTO`: create requiere `tipo`, `versionActual`, `archivoUrl`, `hash`, `acceso`, `fecha`; `nivelId` es opcional y debe pertenecer al tenant. Update acepta el subconjunto de esos campos.
- `NOTICIA`: create requiere `tipo`, `titulo`, `contenido`, `categoria`; `audioUrl`, `fotoUrl`, `videoUrl` opcionales. Update/archive requiere autor o rol administrador.

Cada operación usa transacción independiente. El POST devuelve `processedOperationIds`, `failedOperationIds`, cambios procesados desde `lastSyncTimestamp` y paginación; una operación inválida se registra `FAILED` y no detiene las siguientes. GET pull devuelve solo `PROCESSED`, como `{ items, nextCursor, hasMore }`.

## Operaciones relacionadas no HTTP

- Socket.IO namespace `/notifications`: autenticar con `handshake.auth.token`; opcionalmente pasar `orgId` para unirse al room de una organización tras validar membership activo. No enviar el JWT como query param.
- `/metrics` es un endpoint Prometheus version-neutral excluido del OpenAPI.
- No existe aún controlador backend de documentos ni rutas `/api/v1/documents/upload`, `/init`, `/chunk` o `/complete`; no usar el contrato Android como confirmación de que esas rutas están disponibles.

## Generación del documento

En un backend que haya iniciado correctamente, obtener la especificación vigente con:

```powershell
Invoke-WebRequest http://localhost:3000/api/docs-json -OutFile openapi.json
```

La generación de este snapshot usó el scanner de `SwaggerModule.createDocument()` y sus operation IDs/status codes. La URL local no estaba levantada; además, el arranque actual de Nest falla porque `NotificationsGateway` no resuelve `JwtService` desde `NotificationsModule`. Las definiciones DTO del snapshot exportado tampoco incluían propiedades, por lo que las descripciones anteriores se comprobaron contra el código. Corregir el arranque y regenerar esta referencia al cambiar rutas o DTOs.

