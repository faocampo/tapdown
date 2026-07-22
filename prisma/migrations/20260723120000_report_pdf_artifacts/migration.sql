ALTER TABLE "report_snapshots"
  ADD COLUMN IF NOT EXISTS "rendered_pdf_uri" TEXT,
  ADD COLUMN IF NOT EXISTS "rendered_pdf_hash" TEXT;
