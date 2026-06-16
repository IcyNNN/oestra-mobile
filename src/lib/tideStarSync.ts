import type { DailyDimensions } from "../types/database";
import { supabase } from "./supabase";

function localTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

type TideStarListener = (dimensions: DailyDimensions | null) => void;
const listeners = new Set<TideStarListener>();

export function subscribeTideStar(listener: TideStarListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notifyTideStar(dimensions: DailyDimensions | null) {
  listeners.forEach((listener) => listener(dimensions));
}

export async function fetchTodayDimensions(
  date = localTodayIso(),
): Promise<DailyDimensions | null> {
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return null;

  const { data, error } = await supabase
    .from("daily_dimensions")
    .select("*")
    .eq("user_id", uid)
    .eq("date", date)
    .maybeSingle();

  if (error) {
    console.warn("fetchTodayDimensions:", error.message);
    return null;
  }

  return (data as DailyDimensions | null) ?? null;
}

/** Recompute today's Tide Star after chat / health data changes, then broadcast to listeners. */
export async function refreshTideStar(
  date = localTodayIso(),
  options?: { recompute?: boolean },
): Promise<DailyDimensions | null> {
  if (options?.recompute !== false) {
    const { error } = await supabase.functions.invoke("calculate-dimensions", {
      body: { date, force: true },
    });
    if (error) {
      console.warn("refreshTideStar:", error.message);
    }
  }

  const latest = await fetchTodayDimensions(date);
  notifyTideStar(latest);
  return latest;
}

export { localTodayIso };
