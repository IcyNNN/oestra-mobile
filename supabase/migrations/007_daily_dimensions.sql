-- Tide Star: daily five-dimension energy scores (Cycle / Sleep / Movement / Nutrition / Mood)

CREATE TABLE IF NOT EXISTS public.daily_dimensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users (id) ON DELETE CASCADE NOT NULL,
  date date NOT NULL,

  cycle_score float,
  sleep_score float,
  movement_score float,
  nutrition_score float,
  mood_score float,

  overall_energy float,

  ai_cycle_score float,
  ai_sleep_score float,
  ai_movement_score float,
  ai_nutrition_score float,
  ai_mood_score float,

  user_adjusted boolean NOT NULL DEFAULT false,

  score_breakdown jsonb,
  daily_insight text,
  star_description text,
  cross_dimension_insight text,

  cycle_day int4,
  cycle_phase text,

  generated_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT daily_dimensions_user_date_unique UNIQUE (user_id, date)
);

CREATE INDEX IF NOT EXISTS idx_daily_dim_user_date ON public.daily_dimensions (user_id, date DESC);

COMMENT ON TABLE public.daily_dimensions IS 'Tide Star daily 5-dimension scores (1–5) + AI insights.';

ALTER TABLE public.daily_dimensions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_dimensions_select_own" ON public.daily_dimensions;
DROP POLICY IF EXISTS "daily_dimensions_insert_own" ON public.daily_dimensions;
DROP POLICY IF EXISTS "daily_dimensions_update_own" ON public.daily_dimensions;

CREATE POLICY "daily_dimensions_select_own" ON public.daily_dimensions
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE POLICY "daily_dimensions_insert_own" ON public.daily_dimensions
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

CREATE POLICY "daily_dimensions_update_own" ON public.daily_dimensions
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
