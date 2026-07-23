WITH ranked_sources AS (
  SELECT
    "id",
    "source_id",
    row_number() OVER (
      PARTITION BY "source_id"
      ORDER BY "created_at" ASC, "id" ASC
    ) AS source_position
  FROM "demand_items"
  WHERE "source_id" IS NOT NULL
)
UPDATE "demand_items" AS demand
SET
  "metadata" = COALESCE(demand."metadata", '{}'::jsonb) || jsonb_build_object(
    'detachedDuplicateSourceId', demand."source_id"::text,
    'sourceLinkDetachedByMigration', '20260727200000_demand_source_uniqueness'
  ),
  "source_id" = NULL
FROM ranked_sources
WHERE ranked_sources."id" = demand."id"
  AND ranked_sources.source_position > 1;

CREATE UNIQUE INDEX "demand_items_source_id_key" ON "demand_items"("source_id");
