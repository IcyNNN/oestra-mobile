ALTER TABLE public.daily_dimensions
  ADD COLUMN IF NOT EXISTS lucky_note text;

COMMENT ON COLUMN public.daily_dimensions.lucky_note IS 'Daily fortune-cookie style lucky note for the home screen.';
