ALTER TABLE public.report_snapshots
  ADD COLUMN IF NOT EXISTS rendered_pdf_uri text,
  ADD COLUMN IF NOT EXISTS rendered_pdf_hash text;
