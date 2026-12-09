CREATE TABLE "BlockchainAnchor" (
  "id" TEXT NOT NULL,
  "hash" TEXT NOT NULL,
  "hashAnterior" TEXT,
  "organizacionId" TEXT NOT NULL,
  "entidad" TEXT NOT NULL,
  "entidadId" TEXT NOT NULL,
  "blockRef" TEXT,
  "txId" TEXT,
  "estado" TEXT NOT NULL DEFAULT 'PENDING',
  "error" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BlockchainAnchor_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BlockchainAnchor_organizacionId_hash_createdAt_id_idx"
  ON "BlockchainAnchor"("organizacionId", "hash", "createdAt", "id");

ALTER TABLE "BlockchainAnchor"
  ADD CONSTRAINT "BlockchainAnchor_organizacionId_fkey"
  FOREIGN KEY ("organizacionId") REFERENCES "Organizacion"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
