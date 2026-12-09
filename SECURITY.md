# Seguridad

## Límites multi-tenant

- `JwtAuthGuard` es global. Las rutas públicas deben declarar explícitamente `@Public()`; no se deben abrir rutas por ausencia de un guard local.
- `TenantGuard` resuelve el membership del usuario autenticado a partir de `X-Organization-Id`. Valida que el header sea un único UUID, que coincida con `:orgId` en la ruta y que el usuario pertenezca a esa organización. Por defecto exige `estadoVida=ACTIVO`.
- Los controladores tenant-scoped deben usar `@RequireTenant()` y los servicios deben filtrar todas las lecturas/escrituras por el `organizacionId` del contexto autenticado. No autorizar por un `organizacionId` enviado solamente en body/query.
- `@SkipTenant()` y `@AllowInactiveTenantMember()` son excepciones explícitas, no conveniencias. El segundo permite que la lógica de negocio responda con el estado preciso del recurso (por ejemplo, HTTP 410 para un miembro fallecido que intenta votar); no elimina las verificaciones de organización del servicio.
- Roles/autoridad se validan además del membership y deben comprobarse en el servicio para operaciones sensibles. No confiar solo en IDs, roles o claims enviados por el cliente.
- Las rutas públicas actuales incluyen registro/login/refresh, detalles públicos/directorio de organización y probes de salud. La métrica `/metrics` también es pública al nivel HTTP: mantenerla en red privada o protegerla en el proxy.

## Autenticación, validación y secretos

- Enviar access token como `Authorization: Bearer <JWT>`. El valor por defecto de `JWT_EXPIRES_IN` es 15 minutos; refresh tokens se rotan y sus hashes se guardan en lugar del token en claro.
- Las contraseñas de registro tienen entre 12 y 128 caracteres y se almacenan con bcrypt. Nunca registrar contraseñas, JWT, refresh tokens, claves FCM, wallets ni connection profiles.
- `JWT_SECRET` debe ser aleatorio y tener al menos 32 bytes. Rotarlo con un plan de invalidación de tokens; no reutilizar la clave de desarrollo.
- `ValidationPipe` global usa `whitelist`, `forbidNonWhitelisted` y `transform`: declarar y validar cada campo de entrada. Las consultas numéricas deben convertirse explícitamente a número y los campos opcionales no deben aceptar `null` accidentalmente.
- CORS usa `CORS_ORIGINS`; limitarlo a los orígenes de confianza. Mantener Helmet y TLS en el punto de entrada público. No confiar en CORS como control de autorización.
- Secretos solo desde gestor de secretos/entorno, nunca en Git, imágenes, issues ni artefactos de CI. `.env.example` contiene placeholders; crear valores nuevos antes de exponer un entorno.

## Votos e idempotencia

- Los votos se guardan bajo la organización, mesa y membership activa, dentro de una transacción serializable, y existe unicidad para un voto por miembro/mesa.
- `POST /api/v1/elections/:id/votes` exige `Idempotency-Key` (máximo 200 caracteres). Reintentar con la misma clave y el mismo cuerpo devuelve la respuesta guardada; cambiar el cuerpo con la misma clave produce conflicto. No generar una clave nueva al reintentar un voto offline.
- Un miembro con `estadoVida=FALLECIDO` recibe HTTP 410 y no puede votar. La restricción de unicidad en base de datos continúa siendo la última defensa ante carreras.

## Flujo y datos de fallecimiento

1. Un miembro activo autenticado con tenant de la organización puede invocar la solicitud para un membership; el servicio valida que el miembro objetivo exista, esté activo y tenga un superior inmediato. El servicio actual no comprueba un rol específico del solicitante. Adjunta un único archivo multipart `evidencia` de hasta 10 MiB. Si la política organizativa exige que solo una autoridad la inicie, agregar y probar esa autorización explícitamente.
2. La solicitud se almacena en MinIO en una ruta privada, registra el superior inmediato como aprobador y crea una primera entrada con SHA-256.
3. Cada aprobación/rechazo comprueba organización, estado pendiente y nivel del aprobador. Se añade al timeline un evento con `hashAnterior` y nuevo hash; la transacción escribe también auditoría y un registro `BlockchainAnchor`.
4. Una aprobación actualiza `estadoVida=FALLECIDO` para todas las membresías del usuario (`usuarioId`) en todas sus organizaciones. La cadena de autoridad de la solicitud continúa en la organización iniciadora y se notifican los superiores activos.
5. El estado de fallecido bloquea el voto en todas las organizaciones. Las notificaciones llevan el hash de evento para poder contrastar la cadena.

Tratar evidencia, CI, nombres y notificaciones como datos sensibles: limitar IAM de MinIO, no hacer público el bucket ni sus prefijos, cifrar transporte/almacenamiento, no incluir el archivo o URL firmada en logs, y aprobar una retención legal antes de eliminar evidencia. El flujo actual guarda referencia `minio://`; no implementa auto-borrado de esos objetos.

## Notificaciones y WebSocket

El namespace Socket.IO `/notifications` autentica con `handshake.auth.token`, no con un query param. El usuario debe estar activo; se une a `user:{userId}` y solo se une a `org:{orgId}` tras validar membership activo. El socket se desconecta al expirar el JWT. Proteger `FCM_SERVICE_ACCOUNT_JSON` y tokens FCM como secretos. Aplicar proxy WebSocket y allowlist de orígenes en producción.

## Estadísticas y caché

`GET /api/v1/stats/state` y `GET /api/v1/organizations/:orgId/stats` proyectan campos agregados explícitos; no deben incluir identificadores de usuario, CI ni filas personales. `POST .../consent` registra la decisión, pero no asumir que el servicio de agregación usa esa tabla hasta que la definición de las vistas materializadas lo demuestre.

Redis es infraestructura compartida con caché, BullMQ, idempotencia y rooms de Socket.IO. Restringirlo a red privada, exigir TLS/autenticación donde corresponda y limitar la observabilidad del contenido de jobs. Los feeds cacheados pueden incluir nombre/id del autor; no se consideran anónimos por estar en Redis.

## Pruning y retención automática

- Política: el pruning automático de datos de producto se limita a claves temporales de caché con TTL. No borrar automáticamente miembros, votos, documentos, evidencia, anclajes, eventos de fallecimiento ni registros de auditoría.
- TTL implementados: feed/estado de noticias y stats de organización 5 minutos; stats estatales 1 hora; respuestas HTTP idempotentes 24 horas. BullMQ aplica su retención de jobs completados/fallidos, no de registros de negocio.
- Hay una tarea diaria separada que elimina refresh tokens y solicitudes de recuperación ya vencidas; es expiración de credenciales, no poda de datos de organización. La tarea semanal `prune-old-audit` está deliberadamente deshabilitada y no elimina auditoría.
- No habilitar borrado/retención de auditoría o evidencia hasta que exista una política aprobada, requisitos legales y un proceso de backup/restore verificado. La partición de tablas no constituye autorización para descartar particiones.

## Incidentes y reporte

Ante exposición de token, secreto o dato tenant: revocar/rotar la credencial afectada, limitar acceso de red, preservar logs/auditoría, identificar `organizacionId`/usuarios afectados sin copiar datos personales a canales públicos, y comprobar consistencia de auditoría/hash antes de restaurar o reprocesar. No publicar secretos ni dumps en tickets.
