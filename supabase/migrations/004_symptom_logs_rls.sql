-- symptom_logs: RLS so authenticated clients can sync health / manual rows (was often missing → silent insert failures).

ALTER TABLE public.symptom_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "symptom_logs_select_own" ON public.symptom_logs;
DROP POLICY IF EXISTS "symptom_logs_insert_own" ON public.symptom_logs;
DROP POLICY IF EXISTS "symptom_logs_update_own" ON public.symptom_logs;
DROP POLICY IF EXISTS "symptom_logs_delete_own" ON public.symptom_logs;

CREATE POLICY "symptom_logs_select_own" ON public.symptom_logs FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "symptom_logs_insert_own" ON public.symptom_logs FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "symptom_logs_update_own" ON public.symptom_logs FOR UPDATE TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "symptom_logs_delete_own" ON public.symptom_logs FOR DELETE TO authenticated
  USING (auth.uid() = user_id);
