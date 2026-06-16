import { useCallback, useEffect, useRef, useState } from "react";

import type { DailyDimensions, TideStarDimension } from "../types/database";
import { subscribeTideStar } from "../lib/tideStarSync";
import { supabase } from "../lib/supabase";

function localTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const EDGE_FN_TIMEOUT_MS = 20_000;

async function invokeWithTimeout<T>(
  fn: () => Promise<{ data: T | null; error: { message: string } | null }>,
  timeoutMs: number,
): Promise<{ data: T | null; error: { message: string } | null }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Tide Star 计算超时，请稍后重试")), timeoutMs);
    void fn()
      .then((result) => {
        clearTimeout(timer);
        resolve(result);
      })
      .catch((e) => {
        clearTimeout(timer);
        reject(e);
      });
  });
}

export function useTideStar() {
  const [dimensions, setDimensions] = useState<DailyDimensions | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(async (date = localTodayIso(), options?: { force?: boolean; silent?: boolean }) => {
    const silent = options?.silent === true;
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError(null);

    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) {
        if (mountedRef.current) setDimensions(null);
        return;
      }

      if (!options?.force) {
        const { data: existing } = await supabase
          .from("daily_dimensions")
          .select("*")
          .eq("user_id", uid)
          .eq("date", date)
          .maybeSingle();

        if (existing) {
          if (mountedRef.current) setDimensions(existing as DailyDimensions);
          return;
        }
      }

      const { data: computed, error: fnErr } = await invokeWithTimeout(
        () =>
          supabase.functions.invoke<DailyDimensions>("calculate-dimensions", {
            body: { date, force: options?.force === true },
          }),
        EDGE_FN_TIMEOUT_MS,
      );

      if (fnErr) throw new Error(fnErr.message);

      const payload = computed as DailyDimensions | { error?: string } | null;
      if (payload && typeof payload === "object" && "id" in payload) {
        if (mountedRef.current) setDimensions(payload);
      } else if (
        payload &&
        typeof payload === "object" &&
        "error" in payload &&
        typeof payload.error === "string"
      ) {
        throw new Error(payload.error);
      }
    } catch (e) {
      if (mountedRef.current) {
        setError(e instanceof Error ? e.message : "无法加载 Tide Star");
      }
    } finally {
      if (mountedRef.current) {
        if (!silent) setLoading(false);
        else setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    return subscribeTideStar((next) => {
      if (mountedRef.current && next) {
        setDimensions(next);
        setError(null);
      }
    });
  }, []);

  const loadFromDb = useCallback(async (date = localTodayIso()) => {
    setRefreshing(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) {
        if (mountedRef.current) setDimensions(null);
        return;
      }
      const { data: existing, error: dbErr } = await supabase
        .from("daily_dimensions")
        .select("*")
        .eq("user_id", uid)
        .eq("date", date)
        .maybeSingle();
      if (dbErr) throw new Error(dbErr.message);
      if (mountedRef.current) setDimensions((existing as DailyDimensions | null) ?? null);
    } catch (e) {
      if (mountedRef.current) {
        setError(e instanceof Error ? e.message : "无法加载 Tide Star");
      }
    } finally {
      if (mountedRef.current) setRefreshing(false);
    }
  }, []);

  const adjustScore = useCallback(
    async (dimension: TideStarDimension, score: number, keepAi = false) => {
      if (!dimensions) return;
      const col = `${dimension}_score` as keyof DailyDimensions;
      const aiCol = `ai_${dimension}_score` as keyof DailyDimensions;
      const aiVal = dimensions[aiCol] as number | null;
      const nextScore = keepAi ? aiVal : score;
      const prevBreakdown =
        dimensions.score_breakdown && typeof dimensions.score_breakdown === "object"
          ? (dimensions.score_breakdown as Record<string, unknown>)
          : {};
      const prevOverrides =
        prevBreakdown.user_overrides && typeof prevBreakdown.user_overrides === "object"
          ? (prevBreakdown.user_overrides as Record<string, number>)
          : {};

      const patch: Record<string, unknown> = {
        [col]: nextScore,
        user_adjusted: !keepAi || dimensions.user_adjusted,
        score_breakdown: {
          ...prevBreakdown,
          user_overrides: keepAi
            ? Object.fromEntries(Object.entries(prevOverrides).filter(([k]) => k !== dimension))
            : { ...prevOverrides, [dimension]: nextScore },
        },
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

  const refresh = useCallback(async (date = localTodayIso()) => {
    await loadFromDb(date);
  }, [loadFromDb]);

  return { dimensions, loading, refreshing, error, load, refresh, adjustScore, today: localTodayIso() };
}
