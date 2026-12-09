# Contributing

## Estructura del repositorio

```text
src/
  main.ts, app.module.ts       Bootstrap HTTP y registro de módulos
  config/                      Validación Zod del entorno
  common/                      Guards, decorators, DTOs compartidos, filtros, interceptors
  database/                    PrismaService y módulo de base de datos
  cache/                       RedisService y adapter Redis para Socket.IO
  storage/                     Cliente MinIO
  queue/                       BullMQ, processors y entrypoint del worker
  modules/
    auth/ users/               Autenticación y cuenta/token FCM
    organizations/ members/   Tenant, jerarquía, membresías y bajas
    elections/ news/           Procesos electorales y noticias
    sync/ stats/ blockchain/   Delta sync, agregados y anclaje
    notifications/ health/     Gateway/FCM, health y métricas
    documents/                 Límite de módulo; aún sin controlador HTTP
prisma/
  schema.prisma
  migrations/<timestamp_name>/migration.sql
docker/                        Compose, Dockerfile y configuración operacional
client/                        Cliente Kotlin/Retrofit y módulo Android
test/
  e2e/                         Suites Supertest
  unit/                        Tests auxiliares
src/**/*.spec.ts               Unit tests junto al módulo
load/k6/                       Smoke test k6
load-test/                     Perfil de carga y reporte
```

Los controladores son la frontera HTTP; los servicios contienen reglas y persistencia vía Prisma; DTOs viven con el módulo. Los módulos de infraestructura existentes (`PrismaModule`, Redis, Queue y MinIO) se importan donde se necesitan. Exportar solo providers usados fuera del módulo y evitar módulos globales/ciclos nuevos.

## Convenciones

- Seguir TypeScript estricto, nombres Nest existentes (`FeatureModule`, `FeatureController`, `FeatureService`, `CreateFeatureDto`) y el estilo del directorio.
- Mantener controllers pequeños: parsear params/headers/body y delegar. No duplicar reglas de autorización en el cliente.
- Validar todo input con `class-validator`; para query strings numéricas usar `@Type(() => Number)`. `ValidationPipe` global rechaza propiedades no declaradas (`whitelist` + `forbidNonWhitelisted`).
- Para un campo opcional que no admite `null`, usar una validación condicional en lugar de `@IsOptional()` si el tipo/contrato lo exige.
- Lanzar excepciones Nest explícitas (`BadRequestException`, `ForbiddenException`, `NotFoundException`, `ConflictException`, `GoneException`, etc.). No devolver respuestas 200 con errores ni ocultar fallos de base de datos.
- No retornar datos Prisma indiscriminadamente: seleccionar y mapear solo campos del contrato, especialmente para estadísticas, memberships y eventos sensibles.
- Operaciones multi-tabla deben usar transacciones. Añadir índices/unique constraints en Prisma que reflejen los invariantes y probar carreras/idempotencia con claves estables.
- Para un endpoint tenant-scoped, aplicar `@RequireTenant()`, obtener el tenant verificado por `TenantGuard` y volver a incluir `organizacionId` en las consultas de servicio. `@Public()`/`@SkipTenant()` requieren una justificación de seguridad.
- Mantener DTOs/controladores unit-tested; errores esperados y escenarios cross-tenant merecen casos explícitos. Las operaciones de cola deben ser idempotentes bajo reintento.
- No registrar JWT, contraseñas, tokens FCM, secretos, evidencia ni payloads que contengan PII. Nunca guardar secretos en Git.

## Añadir un módulo NestJS

1. Crear `src/modules/<feature>/` con `feature.module.ts`, controller/service, `dto/` y pruebas `*.spec.ts` pertinentes.
2. Registrar controllers/providers en el módulo. Exportar un service solo si otro módulo realmente lo inyecta.
3. Importar el módulo en `src/app.module.ts`. Para reutilizar un provider, importarlo desde su módulo propietario; no listar la misma clase provider en varios módulos.
4. Añadir DTOs específicos por caso de uso y probar validación, autorización, tenant mismatch, recurso ausente y éxito. Usar `@Public()` solo para rutas intencionalmente públicas.
5. Si se agrega una cola, registrar nombre, opciones de retry/backoff/retención, processor y pruebas; diseñar el processor para entrega al menos una vez. No asumir que una llamada se ejecuta exactamente una vez.
6. Documentar la ruta en Swagger con `@ApiOperation`, parámetros/cuerpos/respuestas cuando corresponda, y comprobar que aparece en `/api/docs-json`.
7. Actualizar estas guías y `API.md` si cambia el contrato. No añadir endpoints del cliente Android como si existieran en el servidor.

## Cambios de esquema y migraciones Prisma

1. Editar `prisma/schema.prisma`, incluyendo relaciones, `onDelete`, índices, unicidad y tipos que correspondan.
2. En desarrollo local con una base disposable, generar y aplicar una migración:

   ```powershell
   npx prisma migrate dev --name descripcion_corta
   npm run prisma:generate
   ```

3. Revisar el SQL generado, el diff del schema y las pruebas con datos vacíos y existentes. No reescribir migraciones ya aplicadas; crear una nueva migración correctiva.
4. Para entornos desplegados, ejecutar `npm run prisma:deploy` una sola vez como paso de release; no desde cada réplica.
5. Para cambios que requieran backfill, diseñar una migración expand/contract compatible con la versión anterior y medir locks/tiempo en una copia representativa.

## Pruebas y verificaciones

Instalar dependencias con `npm ci`. Los comandos habituales son:

```powershell
npm run build
npm run lint
npm test -- --runInBand
npm run test:e2e
```

Las unitarias de servicios viven junto al código. `test/e2e/app.e2e-spec.ts` usa Supertest; el flujo contra PostgreSQL/Redis de Compose es opt-in:

```powershell
docker compose --env-file .env -f docker/docker-compose.yml up -d
$env:SISO_DOCKER_E2E = "true"
npm run test:e2e
Remove-Item Env:SISO_DOCKER_E2E
```

Usar una base disposable y no ejecutar E2E destructivos contra datos compartidos/producción. Para la prueba k6 y sus prerrequisitos, ver [load-test/REPORT.md](./load-test/REPORT.md). La instrumentación Android se compila aparte desde `client/android-news`.
