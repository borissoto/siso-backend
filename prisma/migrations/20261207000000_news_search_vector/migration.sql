ALTER TABLE "Noticia"
  ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
    to_tsvector('spanish', coalesce("titulo", '') || ' ' || coalesce("contenido", ''))
  ) STORED;

CREATE INDEX "Noticia_searchVector_idx"
  ON "Noticia" USING GIN ("searchVector");
