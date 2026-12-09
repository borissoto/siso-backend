CREATE TABLE "SyncQueue" (
  "id" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "organizacionId" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "payload" BYTEA NOT NULL,
  "estado" TEXT NOT NULL,
  "prioridad" INTEGER NOT NULL DEFAULT 0,
  "intentos" INTEGER NOT NULL DEFAULT 0,
  "proximaReintento" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "SyncQueue_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SyncQueue_operationId_key" ON "SyncQueue"("operationId");
CREATE INDEX "SyncQueue_organizacionId_createdAt_id_idx"
  ON "SyncQueue"("organizacionId", "createdAt", "id");

ALTER TABLE "SyncQueue"
  ADD CONSTRAINT "SyncQueue_organizacionId_fkey"
  FOREIGN KEY ("organizacionId") REFERENCES "Organizacion"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
