-- =============================================================================
-- Oestra — Health records, sync log, insight events, daily_states / proactive
-- extensions, symptom_logs source semantics.
-- Safe re-run: IF NOT EXISTS / DROP POLICY IF EXISTS where applicable.
-- Run AFTER 001–004. pg_cron / pg_net: configure in Supabase Dashboard separately.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- symptom_logs.source — extend semantics + HealthKit/Health Connect dedup only
-- -----------------------------------------------------------------------------
COMMENT ON COLUMN public.symptom_logs.source IS
  'manual | healthkit | health_connect | chat_import | ai_extracted';

DROP INDEX IF EXISTS public.idx_symptom_logs_health_sync;

CREATE UNIQUE INDEX IF NOT EXISTS idx_symptom_logs_health_dedup
  ON public.symptom_logs (user_id, logged_on, log_type, source)
  WHERE source IN ('healthkit', 'health_connect');

-- Upserts from chat persistence (source = chat_import) still need a matching unique:
CREATE UNIQUE INDEX IF NOT EXISTS idx_symptom_logs_chat_import_dedup
  ON public.symptom_logs (user_id, logged_on, log_type, source)
  WHERE source = 'chat_import';

-- -----------------------------------------------------------------------------
-- health_records — HealthKit / Health Connect (and optional manual/ai) samples
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,

  category text NOT NULL,
  data_type text NOT NULL,

  value_numeric double precision,
  value_text text,
  unit text,

  recorded_date date NOT NULL,
  start_time timestamptz,
  end_time timestamptz,

  source text NOT NULL,
  source_device text,
  source_app text,

  cycle_day integer,
  cycle_phase text,

  is_aggregated boolean NOT NULL DEFAULT false,
  raw_data jsonb,

  -- Stable dedup key for upsert (NULL start_time → epoch)
  start_time_dedup timestamptz GENERATED ALWAYS AS (COALESCE(start_time, '1970-01-01 00:00:00+00'::timestamptz)) STORED,

  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_hr_user_date_type
  ON public.health_records (user_id, recorded_date DESC, data_type);

CREATE INDEX IF NOT EXISTS idx_hr_user_category
  ON public.health_records (user_id, category, recorded_date DESC);

CREATE INDEX IF NOT EXISTS idx_hr_user_cycle
  ON public.health_records (user_id, cycle_phase, data_type);

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_dedup_sync
  ON public.health_records (user_id, recorded_date, data_type, source, start_time_dedup)
  WHERE source IN ('healthkit', 'health_connect');

COMMENT ON TABLE public.health_records IS
  'Objective device-backed samples (HK/HC); finer granularity than symptom_logs.';

ALTER TABLE public.health_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_records_select_own" ON public.health_records;
DROP POLICY IF EXISTS "health_records_insert_own" ON public.health_records;
DROP POLICY IF EXISTS "health_records_update_own" ON public.health_records;
DROP POLICY IF EXISTS "health_records_delete_own" ON public.health_records;

CREATE POLICY "health_records_select_own" ON public.health_records FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY "health_records_insert_own" ON public.health_records FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY "health_records_update_own" ON public.health_records FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "health_records_delete_own" ON public.health_records FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- health_sync_log — per-sync run diagnostics
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.health_sync_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,

  source text NOT NULL,
  sync_type text NOT NULL,

  data_types_requested text[] NOT NULL DEFAULT '{}'::text[],
  date_range_start date,
  date_range_end date,

  status text NOT NULL DEFAULT 'pending',
  records_fetched integer NOT NULL DEFAULT 0,
  records_inserted integer NOT NULL DEFAULT 0,
  records_skipped integer NOT NULL DEFAULT 0,
  records_failed integer NOT NULL DEFAULT 0,

  error_message text,
  error_details jsonb,

  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  duration_ms integer,

  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_health_sync_log_user ON public.health_sync_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_health_sync_log_status ON public.health_sync_log (user_id, status);

COMMENT ON TABLE public.health_sync_log IS 'HealthKit/Health Connect sync run audit trail.';

ALTER TABLE public.health_sync_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "health_sync_log_select_own" ON public.health_sync_log;
DROP POLICY IF EXISTS "health_sync_log_insert_own" ON public.health_sync_log;
DROP POLICY IF EXISTS "health_sync_log_update_own" ON public.health_sync_log;
DROP POLICY IF EXISTS "health_sync_log_delete_own" ON public.health_sync_log;

CREATE POLICY "health_sync_log_select_own" ON public.health_sync_log FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY "health_sync_log_insert_own" ON public.health_sync_log FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);
CREATE POLICY "health_sync_log_update_own" ON public.health_sync_log FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "health_sync_log_delete_own" ON public.health_sync_log FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

-- -----------------------------------------------------------------------------
-- insight_events — AI-generated insight deliveries (L1 / product surface)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.insight_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,

  insight_type text NOT NULL,

  title text,
  content text NOT NULL,

  data_dimensions text[],
  data_date_range_start date,
  data_date_range_end date,

  cycle_day integer,
  cycle_phase text,
  onboarding_day integer,

  related_insight_id uuid REFERENCES public.insight_events (id),
  linked_chat_session_id uuid REFERENCES public.chat_sessions (id),
  linked_self_book_chapter_id uuid REFERENCES public.self_book_chapters (id),

  scheduled_for timestamptz,
  delivered_at timestamptz,
  viewed_at timestamptz,
  user_reaction text,
  user_feedback text,

  confidence_score double precision,
  model_used text,
  prompt_tokens integer,

  is_delivered boolean NOT NULL DEFAULT false,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_insight_user_type ON public.insight_events (user_id, insight_type);
CREATE INDEX IF NOT EXISTS idx_insight_user_date ON public.insight_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_insight_user_onboarding ON public.insight_events (user_id, onboarding_day);
CREATE INDEX IF NOT EXISTS idx_insight_undelivered ON public.insight_events (user_id, is_delivered)
  WHERE is_delivered = false;
CREATE INDEX IF NOT EXISTS idx_insight_unread ON public.insight_events (user_id, is_read)
  WHERE is_read = false;

COMMENT ON TABLE public.insight_events IS 'AI insight cards / letters / predictions; inserted by Edge/service role.';

ALTER TABLE public.insight_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "insight_events_select_own" ON public.insight_events;
DROP POLICY IF EXISTS "insight_events_update_own" ON public.insight_events;

CREATE POLICY "insight_events_select_own" ON public.insight_events FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
CREATE POLICY "insight_events_update_own" ON public.insight_events FOR UPDATE TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- Inserts: service role (cron / Edge) bypasses RLS; do not grant blanket INSERT to clients.

-- -----------------------------------------------------------------------------
-- daily_states — link to primary insight + richer card payload
-- -----------------------------------------------------------------------------
ALTER TABLE public.daily_states
  ADD COLUMN IF NOT EXISTS primary_insight_id uuid REFERENCES public.insight_events (id);
ALTER TABLE public.daily_states
  ADD COLUMN IF NOT EXISTS data_dimensions text[];
ALTER TABLE public.daily_states
  ADD COLUMN IF NOT EXISTS health_summary jsonb;
ALTER TABLE public.daily_states
  ADD COLUMN IF NOT EXISTS led_to_chat boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.daily_states.primary_insight_id IS 'Dominant insight_event powering this daily card.';
COMMENT ON COLUMN public.daily_states.health_summary IS 'Structured summary snippet from health_records + symptom_logs.';

-- -----------------------------------------------------------------------------
-- ai_proactive_log — link back to originating insight + onboarding context
-- -----------------------------------------------------------------------------
ALTER TABLE public.ai_proactive_log
  ADD COLUMN IF NOT EXISTS source_insight_id uuid REFERENCES public.insight_events (id);
ALTER TABLE public.ai_proactive_log
  ADD COLUMN IF NOT EXISTS onboarding_day integer;

COMMENT ON COLUMN public.ai_proactive_log.source_insight_id IS 'Optional insight_event that triggered this proactive message.';

-- -----------------------------------------------------------------------------
-- Optional verify (run manually in SQL editor):
-- SELECT table_name, count(*) AS column_count
-- FROM information_schema.columns
-- WHERE table_schema = 'public'
-- GROUP BY table_name ORDER BY table_name;
-- =============================================================================
