import { supabase } from "./supabase";
import type { HealthSummaryRow } from "./healthTimelineSummary";

export interface StorybookInvokeResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  error?: string;
  chapter_number?: number;
}

/** Ask Edge to regenerate 《身体时间轴之书》 from cloud health_records. */
export async function invokeHealthSyncStorybook(): Promise<{
  data: StorybookInvokeResult | null;
  error: string | null;
}> {
  const { data, error } = await supabase.functions.invoke<StorybookInvokeResult>("health-sync-storybook", {
    body: {},
  });
  if (error) {
    return { data: null, error: error.message };
  }
  if (data?.error) {
    return { data, error: data.error };
  }
  if (data?.skipped) {
    return { data, error: data.reason ?? "storybook_skipped" };
  }
  return { data, error: null };
}

export async function fetchHealthRecordsForTimeline(userId: string, limit = 12_000): Promise<HealthSummaryRow[]> {
  const { data, error } = await supabase
    .from("health_records")
    .select("recorded_date, category, data_type, value_numeric, value_text")
    .eq("user_id", userId)
    .order("recorded_date", { ascending: false })
    .limit(limit);

  if (error) {
    console.warn("[healthStorybook] fetchHealthRecordsForTimeline:", error.message);
    return [];
  }
  return (data ?? []) as HealthSummaryRow[];
}

export async function countUserHealthRecords(userId: string): Promise<number> {
  const { count, error } = await supabase
    .from("health_records")
    .select("*", { count: "exact", head: true })
    .eq("user_id", userId);
  if (error) return 0;
  return count ?? 0;
}
