import { useCallback, useEffect, useState } from "react";

import type { TodayHealthSignals } from "../lib/endocrineAxes";
import { supabase } from "../lib/supabase";

function localTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function shiftDate(iso: string, delta: number): string {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + delta);
  return d.toISOString().slice(0, 10);
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

const EMPTY: TodayHealthSignals = {
  sleepHours: null,
  hrvVsAvgPct: null,
  restingHeartRate: null,
  bodyTempC: null,
  steps: null,
  overallEnergy: null,
  moodScore: null,
};

export function useTodayHealthSignals(
  overallEnergy: number | null,
  moodScore: number | null,
): { signals: TodayHealthSignals; loading: boolean; refresh: () => Promise<void> } {
  const [signals, setSignals] = useState<TodayHealthSignals>({ ...EMPTY, overallEnergy, moodScore });
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) {
        setSignals({ ...EMPTY, overallEnergy, moodScore });
        return;
      }

      const today = localTodayIso();
      const [{ data: todayRows }, { data: hrvRows }] = await Promise.all([
        supabase
          .from("health_records")
          .select("data_type, value_numeric")
          .eq("user_id", uid)
          .eq("recorded_date", today),
        supabase
          .from("health_records")
          .select("value_numeric")
          .eq("user_id", uid)
          .eq("data_type", "hrv")
          .gte("recorded_date", shiftDate(today, -30))
          .lte("recorded_date", today),
      ]);

      const rows = todayRows ?? [];
      const sleepHours = num(rows.find((r) => r.data_type === "sleep")?.value_numeric);
      const steps = num(rows.find((r) => r.data_type === "steps")?.value_numeric);
      const restingHeartRate = num(rows.find((r) => r.data_type === "resting_heart_rate")?.value_numeric);
      const bodyTempC =
        num(rows.find((r) => r.data_type === "basal_body_temperature")?.value_numeric) ??
        num(rows.find((r) => r.data_type === "body_temperature")?.value_numeric);

      const todayHrv = num(rows.find((r) => r.data_type === "hrv")?.value_numeric);
      const hrvVals = (hrvRows ?? []).map((r) => num(r.value_numeric)).filter((n): n is number => n != null);
      const hrvAvg = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
      const hrvVsAvgPct =
        todayHrv != null && hrvAvg != null && hrvAvg > 0
          ? ((todayHrv - hrvAvg) / hrvAvg) * 100
          : null;

      setSignals({
        sleepHours,
        hrvVsAvgPct,
        restingHeartRate,
        bodyTempC,
        steps,
        overallEnergy,
        moodScore,
      });
    } finally {
      setLoading(false);
    }
  }, [moodScore, overallEnergy]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { signals, loading, refresh };
}
