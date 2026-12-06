CREATE TYPE "EstadoVida" AS ENUM ('ACTIVO', 'INACTIVO');

ALTER TABLE "organization_members"
  ADD COLUMN "estado_vida" "EstadoVida" NOT NULL DEFAULT 'ACTIVO',
  ADD COLUMN "nivel_id" UUID;

CREATE INDEX "organization_members_organization_id_estado_vida_idx"
  ON "organization_members"("organization_id", "estado_vida");
