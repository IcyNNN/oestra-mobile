import { useCallback, useEffect, useMemo, useState } from "react";

import {
  localTodayIso,
  parsePeriodStartDate,
  resolveCurrentCycleState,
  type CyclePhase,
} from "../lib/cycleHints";
import { supabase } from "../lib/supabase";

interface CycleLogRow {
  id: string;
  period_start?: string | null;
  cycle_start_date?: string | null;
  created_at: string;
}

function latestPeriodStartLog(logs: CycleLogRow[]): CycleLogRow | undefined {
  for (const log of logs) {
    if (log.period_start) return log;
  }
  return undefined;
}

interface UseCycleDataReturn {
  cycleLogs: CycleLogRow[];
  isLoading: boolean;
  error: string | null;
  currentCycleDay: number;
  currentPhase: CyclePhase;
  nextPeriodDate: Date | null;
  typicalCycleLengthDays: number;
  typicalPeriodLengthDays: number;
  refresh: () => Promise<void>;
}

export function useCycleData(): UseCycleDataReturn {
  const [cycleLogs, setCycleLogs] = useState<CycleLogRow[]>([]);
  const [typicalCycleLengthDays, setTypicalCycleLengthDays] = useState(28);
  const [typicalPeriodLengthDays, setTypicalPeriodLengthDays] = useState(5);
  const [todayKey, setTodayKey] = useState(() => localTodayIso());
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setTodayKey(localTodayIso());
    setIsLoading(true);
    setError(null);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const userId = authData.user?.id;
      if (!userId) {
        setCycleLogs([]);
        setTypicalCycleLengthDays(28);
        return;
      }

      const [{ data: hpRow }, { data, error: fetchError }] = await Promise.all([
        supabase
          .from("hormone_profiles")
          .select("typical_cycle_length_days, typical_period_length_days")
          .eq("user_id", userId)
          .maybeSingle(),
        supabase
          .from("cycle_logs")
          .select("*")
          .eq("user_id", userId)
          .order("period_start", { ascending: false, nullsFirst: false })
          .order("created_at", { ascending: false }),
      ]);

      if (fetchError) {
        throw new Error(fetchError.message);
      }

      const hp = hpRow as {
        typical_cycle_length_days?: number | null;
        typical_period_length_days?: number | null;
      } | null;
      const t = typeof hp?.typical_cycle_length_days === "number" ? hp.typical_cycle_length_days : null;
      const p = typeof hp?.typical_period_length_days === "number" ? hp.typical_period_length_days : null;
      setTypicalCycleLengthDays(t != null && t > 0 ? t : 28);
      setTypicalPeriodLengthDays(p != null && p > 0 ? p : 5);

      setCycleLogs((data as CycleLogRow[] | null) ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "无法加载周期数据。");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const resolvedCycle = useMemo(() => {
    const log = latestPeriodStartLog(cycleLogs);
    const ps = log?.period_start?.trim();
    if (!ps) return null;
    return resolveCurrentCycleState({
      loggedPeriodStartIso: ps,
      typicalCycleLengthDays,
      typicalPeriodLengthDays,
      todayIso: todayKey,
    });
  }, [cycleLogs, typicalCycleLengthDays, typicalPeriodLengthDays, todayKey]);

  const currentCycleDay = resolvedCycle?.cycleDay ?? 1;
  const currentPhase = resolvedCycle?.phase ?? "menstrual";

  const nextPeriodDate = useMemo(() => {
    const effectiveStart = resolvedCycle?.effectivePeriodStartIso;
    if (!effectiveStart) return null;
    const start = parsePeriodStartDate(effectiveStart);
    if (!start) return null;
    const next = new Date(start);
    next.setDate(next.getDate() + typicalCycleLengthDays);
    return next;
  }, [resolvedCycle, typicalCycleLengthDays]);

  return {
    cycleLogs,
    isLoading,
    error,
    currentCycleDay,
    currentPhase,
    nextPeriodDate,
    typicalCycleLengthDays,
    typicalPeriodLengthDays,
    refresh,
  };
}
