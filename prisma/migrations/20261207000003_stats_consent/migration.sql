CREATE TYPE "NivelAgregacionEstadistica" AS ENUM (
  'ORGANIZACION',
  'DEPARTAMENTO',
  'ESTADO'
);

ALTER TABLE "ConsentimientoEstadistica"
  RENAME COLUMN "consentido" TO "comparte";

ALTER TABLE "ConsentimientoEstadistica"
  ADD COLUMN "organizacionId" TEXT,
  ADD COLUMN "nivelAgregacion" "NivelAgregacionEstadistica" NOT NULL DEFAULT 'ORGANIZACION';

DROP INDEX "ConsentimientoEstadistica_usuarioId_key";

CREATE UNIQUE INDEX "ConsentimientoEstadistica_usuarioId_organizacionId_key"
  ON "ConsentimientoEstadistica"("usuarioId", "organizacionId");

ALTER TABLE "ConsentimientoEstadistica"
  ADD CONSTRAINT "ConsentimientoEstadistica_organizacionId_fkey"
  FOREIGN KEY ("organizacionId") REFERENCES "Organizacion"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
