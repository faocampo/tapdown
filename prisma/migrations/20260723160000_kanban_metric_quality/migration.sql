ALTER TABLE public.kanban_metric_daily
  ADD COLUMN IF NOT EXISTS data_quality public."FlowDataQuality" NOT NULL DEFAULT 'exact';
