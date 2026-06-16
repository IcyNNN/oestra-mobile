-- =============================================================================
-- health_records: full UNIQUE index for PostgREST upsert (Supabase JS)
--
-- PostgREST does NOT accept partial UNIQUE indexes as the ON CONFLICT arbiter,
-- which caused: "there is no unique or exclusion constraint matching the ON
-- CONFLICT specification" when upserting from the app (healthSync.ts).
--
-- Replaces idx_hr_dedup_sync (WHERE source IN ('healthkit','health_connect'))
-- with a non-partial unique index on the same columns. Dedup semantics unchanged
-- for HK/HC; manual/ai_inferred rows should still use distinct start_time or
-- tolerate one row per (user, day, type, source, start_time_dedup).
-- Run AFTER 005_health_insight_pipeline.sql.
-- =============================================================================

DROP INDEX IF EXISTS public.idx_hr_dedup_sync;

CREATE UNIQUE INDEX IF NOT EXISTS idx_hr_dedup_key
  ON public.health_records (user_id, recorded_date, data_type, source, start_time_dedup);

COMMENT ON INDEX public.idx_hr_dedup_key IS
  'Dedup + PostgREST upsert onConflict(user_id,recorded_date,data_type,source,start_time_dedup).';
