import { useCallback, useState } from "react";

import type { DailyDimensions, TideStarDimension } from "../types/database";
import { supabase } from "../lib/supabase";

function localTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function useTideStar() {
  const [dimensions, setDimensions] = useState<DailyDimensions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (date = localTodayIso()) => {
    setLoading(true);
    setError(null);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) {
        setDimensions(null);
        return;
      }

      const { data: existing } = await supabase
        .from("daily_dimensions")
        .select("*")
        .eq("user_id", uid)
        .eq("date", date)
        .maybeSingle();

      if (existing) {
        setDimensions(existing as DailyDimensions);
        return;
      }

      const { data: computed, error: fnErr } = await supabase.functions.invoke<DailyDimensions>(
        "calculate-dimensions",
        { body: { date } },
      );

      if (fnErr) throw new Error(fnErr.message);
      if (computed && typeof computed === "object" && "id" in computed) {
        setDimensions(computed);
      } else if ((computed as { error?: string })?.error) {
        throw new Error((computed as { error: string }).error);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法加载 Tide Star");
      setDimensions(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const adjustScore = useCallback(
    async (dimension: TideStarDimension, score: number, keepAi = false) => {
      if (!dimensions) return;
      const col = `${dimension}_score` as keyof DailyDimensions;
      const aiCol = `ai_${dimension}_score` as keyof DailyDimensions;
      const aiVal = dimensions[aiCol] as number | null;
      const nextScore = keepAi ? aiVal : score;

      const patch: Record<string, unknown> = {
        [col]: nextScore,
        user_adjusted: !keepAi,
        updated_at: new Date().toISOString(),
      };

      const scores = {
        cycle: dimension === "cycle" ? nextScore : dimensions.cycle_score,
        sleep: dimension === "sleep" ? nextScore : dimensions.sleep_score,
        movement: dimension === "movement" ? nextScore : dimensions.movement_score,
        nutrition: dimension === "nutrition" ? nextScore : dimensions.nutrition_score,
        mood: dimension === "mood" ? nextScore : dimensions.mood_score,
      };
      const vals = Object.values(scores).filter((v): v is number => v != null);
      patch.overall_energy =
        vals.length > 0 ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;

      const { data, error: upErr } = await supabase
        .from("daily_dimensions")
        .update(patch)
        .eq("id", dimensions.id)
        .select("*")
        .single();

      if (upErr) throw new Error(upErr.message);
      setDimensions(data as DailyDimensions);
    },
    [dimensions],
  );

  return { dimensions, loading, error, load, adjustScore, today: localTodayIso() };
}
