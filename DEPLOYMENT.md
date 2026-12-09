# Despliegue y operación

Este documento describe la configuración presente y separa los servicios ya implementados de las prácticas que deben provisionarse en cada entorno. Compose es una topología de desarrollo, no un despliegue HA de producción.

## Desarrollo local con Docker Compose

Requisitos: Docker Engine/Desktop con Compose v2 y Node.js 20 para tareas fuera del contenedor.

```powershell
Copy-Item .env.example .env
# Edita .env: usa valores locales, reemplaza JWT_SECRET y contraseñas de ejemplo.
docker compose --env-file .env -f docker/docker-compose.yml up --build -d --wait
docker compose --env-file .env -f docker/docker-compose.yml ps
```

Compose levanta NestJS/Fastify (`app`, `app-2`, `app-3`), Nginx, PostgreSQL 15 y una réplica streaming, PgBouncer, Redis 7, MinIO, un servicio `bullmq-worker`, exporters, Prometheus y Grafana. El servicio `app` ejecuta `prisma migrate deploy` antes de iniciar; `app-2` y `app-3` esperan su health check.

| Servicio | URL local |
|---|---|
| API directa | `http://localhost:3000` |
| API por Nginx | `http://localhost` |
| Swagger UI / JSON | `http://localhost:3000/api/docs` / `http://localhost:3000/api/docs-json` |
| Liveness / readiness | `http://localhost:3000/health/live` / `http://localhost:3000/health/ready` |
| Métricas | `http://localhost:3000/metrics` |
| Prometheus / Grafana | `http://localhost:9090` / `http://localhost:3001` |
| Consola MinIO | `http://localhost:9001` |

Use las credenciales de Grafana y MinIO definidas en el `.env` local. No exponga esos puertos fuera de su equipo. Los datos persisten en volúmenes nombrados; `docker compose down` conserva los volúmenes, mientras que `docker compose down -v` elimina las bases y objetos locales.

Para logs y parada:

```powershell
docker compose --env-file .env -f docker/docker-compose.yml logs -f app bullmq-worker
docker compose --env-file .env -f docker/docker-compose.yml down
```

Fabric está deshabilitado por defecto en `.env.example`. El mock de Fabric solo se permite con `NODE_ENV=development`; configure una red real para producción. La readiness actual exige `FABRIC_GATEWAY` accesible: si Fabric no está configurado, `/health/ready` responde 503 aunque PostgreSQL, Redis y MinIO estén disponibles.

## Producción en VPS

### Diseño recomendado

- Construir y versionar una imagen Docker inmutable (`node:20` como runtime), escanearla y promover el mismo digest entre entornos.
- Terminar TLS en un load balancer o proxy administrado. Abrir únicamente 443 (y 80 para redirect/ACME); no publicar PostgreSQL, Redis, PgBouncer, MinIO, Prometheus ni paneles administrativos a Internet.
- Mantener al menos dos réplicas API en hosts/zones separados para alta disponibilidad. El worker BullMQ se despliega como servicio independiente escalable.
- Usar PostgreSQL administrado con backups/PITR, Redis administrado con persistencia/HA adecuada para BullMQ y almacenamiento privado de objetos con versionado y cifrado.
- Inyectar secretos con el gestor del proveedor, no hornearlos en la imagen ni copiar `.env` al repositorio. Montar connection profile y wallet de Fabric como secretos de solo lectura.
- Fijar `NODE_ENV=production`, `PORT`, URLs privadas de dependencias, `JWT_SECRET` aleatorio de al menos 32 bytes, `CORS_ORIGINS` explícito, bucket/credenciales de objetos, credenciales FCM y configuración Fabric.
- Ejecutar `npm run prisma:deploy` una vez como paso de release antes de cambiar tráfico a la nueva versión. No correr migraciones en paralelo desde cada réplica.
- Configurar el proxy para WebSocket upgrades en `/notifications`; si se usa Socket.IO long-polling, conservar afinidad de sesión. El adapter Redis comparte rooms/eventos entre instancias, pero no sustituye la configuración del proxy.

### DigitalOcean

Para una instalación pequeña se puede usar un Droplet con Docker Compose y un balanceador externo. Separar bases/Redis/objetos en servicios administrados cuando estén disponibles y limitar el firewall a la red privada. Para escalar, ejecutar API y worker como servicios/contenedores separados y que el balanceador descubra réplicas; el upstream Nginx actual enumera `app`, `app-2`, `app-3` y no se autoactualiza al agregar N instancias.

DigitalOcean Managed PostgreSQL/Redis y Spaces son opciones de infraestructura. Verifique la compatibilidad S3 del endpoint de objetos con las operaciones MinIO usadas (`putObject`, `copyObject`, `presignedGetObject`) antes de migrar datos. No asuma que un bucket público es adecuado para documentos o evidencia de fallecimiento.

### AWS

Patrón recomendado: ECS/Fargate (o EKS) para API y workers, ALB para HTTP/WebSocket, RDS PostgreSQL, ElastiCache Redis, S3 privado para objetos y Secrets Manager/Parameter Store para credenciales. Ubique servicios en subredes privadas y permita acceso al API/worker solo desde los grupos de seguridad necesarios. Pruebe el endpoint S3 con el cliente actual o adapte el proveedor de almacenamiento antes de cambiar MinIO por S3.

En ambos proveedores, mantener Fabric en una red autorizada y segura; TLS, identidad de servicio, wallet y certificados deben rotarse fuera del repositorio. No activar el mock en producción.

## Backups y recuperación

### Estado implementado

No hay un proceso que genere automáticamente un backup de PostgreSQL. El processor `backups` solo copia un objeto ya existente de `staging/backups/` a `backups/` en MinIO, y rechaza el objeto de origen si no tiene metadata `x-amz-meta-siso-encryption: aes-256-gcm`. Cifrado, generación de dumps, custodia de claves, programación, retención y verificación se deben proveer externamente.

### Política recomendada

1. Definir RPO/RTO por servicio antes de producción.
2. PostgreSQL: snapshots administrados y recuperación a un punto en el tiempo mediante WAL continuo; guardar copias cifradas fuera de la cuenta/zona primaria. Si se usa `pg_dump`, automatizarlo con credenciales desde el secret manager y probar regularmente `pg_restore` en una base aislada.
3. MinIO/S3: activar versionado y replicación/copia independiente; incluir objetos de noticias y evidencias, metadata y claves de referencia. Los objetos no se recuperan al restaurar únicamente PostgreSQL.
4. Proteger las claves de cifrado en KMS/secret manager separado del bucket y de los backups.
5. Redis: decidir explícitamente la recuperación de jobs pendientes BullMQ. La caché puede reconstruirse, pero no borrar el Redis compartido a ciegas si contiene trabajos de negocio. Considerar Redis separado para caché y colas.
6. Documentar snapshots, cifrado, retención y restauración en un runbook; hacer ejercicios de restauración y verificar hashes/relaciones antes de reabrir tráfico.

### Recuperación orientativa

1. Declarar incidente, detener escrituras o poner la API en mantenimiento y preservar logs/estado de colas.
2. Restaurar PostgreSQL a una instancia aislada y recuperar los objetos correspondientes al mismo punto temporal. No sobrescribir la fuente original hasta validar.
3. Verificar esquema y migraciones; aplicar `npm run prisma:deploy` solo si el release restaurado lo requiere y la secuencia es compatible.
4. Reconciliar jobs incompletos a partir de sus estados persistidos. Los consumers deben tolerar reintentos; no volver a enviar votos, operaciones de sync o anclajes con claves nuevas.
5. Reconectar API/workers, revisar `/health/ready`, métricas, errores, conteos y hashes; reabrir tráfico gradualmente.
6. Registrar RPO alcanzado, duración, datos perdidos/reprocesados y acciones correctivas.

## Migraciones, health y monitoring

- Compose ya provisiona Prometheus (scrape cada 15 s) y Grafana, con Postgres/Redis exporters. El API expone `/metrics` fuera del prefijo `/api`; use la red privada para limitar acceso.
- Sondas: `/health/live` indica proceso vivo; `/health/ready` consulta PostgreSQL, Redis, MinIO y Fabric configurado. No usar la readiness actual como health check de un entorno donde Fabric no sea dependencia sin ajustar su política.
- Grafana incluye tráfico, latencia, 5xx, conexiones PostgreSQL, hit ratio Redis y tamaño de colas. Compose no provisiona por sí solo un Alertmanager ni reglas de alertas de producción.
- Alertar sobre p95/5xx, saturación y lag de PostgreSQL, conexiones PgBouncer, replication lag, jobs fallidos/edad de cola, Redis memoria/errores, MinIO disponibilidad/capacidad, Fabric y fallos de backup/restauración.
- Las vistas materializadas `mat_view_org_stats` y `mat_view_state_stats` son requisito para estadísticas y para el cron horario, pero no están creadas por las migraciones versionadas actuales. Provisionarlas antes de usar esos endpoints/schedule.

## Escalado

Consulte [ARCHITECTURE.md](./ARCHITECTURE.md#escalado-horizontal) para el diseño detallado. En resumen: añadir réplicas API detrás de service discovery, escalar workers por cola, usar `DATABASE_READ_URL` solo para lecturas consistentes con réplica y respetar sus límites actuales. El sharding por organización es una decisión posterior a optimizar PostgreSQL, PgBouncer, índices y réplicas.

### Comprobaciones pendientes antes de producción

- La construcción (`npm run build`) no detecta todos los errores del contenedor Nest. Al crear la aplicación se encontró que `NotificationsGateway` requiere `JwtService`, pero `NotificationsModule` no importa el módulo que lo exporta; la inicialización de Nest falla con dependencia no resuelta. Corregir y probar el arranque real antes de desplegar o servir Swagger.
- `QueueModule` registra processors dentro de `AppModule`; `NODE_ROLE` no los desactiva en las instancias API. Confirmar qué procesos consumen cada cola antes de escalar.
- Crear las vistas estadísticas mencionadas arriba y probar el cron en una base migrada.
- Sustituir todos los valores de ejemplo y limitar acceso a métricas, Grafana, MinIO y servicios de datos.
