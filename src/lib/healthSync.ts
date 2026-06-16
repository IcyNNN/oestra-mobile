import { supabase } from "./supabase";
import { resolveCurrentCycleState } from "./cycleHints";
import {
  fetchRecentHealthData,
  type HealthDataPoint,
  type HealthMetricType,
} from "./healthData";

export type HealthRecordCategory =
  | "reproductive"
  | "sleep"
  | "heart"
  | "activity"
  | "body"
  | "nutrition"
  | "mental"
  | "symptom";

function categoryForMetric(t: HealthMetricType): HealthRecordCategory {
  switch (t) {
    case "menstrual_flow":
    case "basal_body_temperature":
      return "reproductive";
    case "sleep":
      return "sleep";
    case "heart_rate":
    case "hrv":
    case "resting_heart_rate":
      return "heart";
    case "steps":
    case "active_energy":
      return "activity";
    case "body_temperature":
      return "body";
    default:
      return "symptom";
  }
}

function displayValue(p: HealthDataPoint): string {
  if (typeof p.value === "number") {
    return `${p.value} ${p.unit}`.trim();
  }
  return String(p.value);
}

function flattenHealthPayload(payload: Awaited<ReturnType<typeof fetchRecentHealthData>>): HealthDataPoint[] {
  return [
    ...payload.heartRate,
    ...payload.hrv,
    ...payload.sleep,
    ...payload.steps,
    ...payload.temperature,
    ...payload.menstrualFlow,
    ...payload.restingHeartRate,
    ...payload.activeEnergy,
  ];
}

async function fetchCycleContext(
  userId: string,
): Promise<{ cycle_day: number | null; cycle_phase: string | null }> {
  try {
    const { data: hp } = await supabase
      .from("hormone_profiles")
      .select("typical_cycle_length_days, typical_period_length_days")
      .eq("user_id", userId)
      .maybeSingle();
    const { data: last } = await supabase
      .from("cycle_logs")
      .select("period_start")
      .eq("user_id", userId)
      .not("period_start", "is", null)
      .order("period_start", { ascending: false })
      .limit(1)
      .maybeSingle();
    const lastStart = last?.period_start as string | undefined;
    if (!lastStart) return { cycle_day: null, cycle_phase: null };

    const resolved = resolveCurrentCycleState({
      loggedPeriodStartIso: lastStart,
      typicalCycleLengthDays: (hp?.typical_cycle_length_days as number) || 28,
      typicalPeriodLengthDays: (hp?.typical_period_length_days as number) || 5,
    });
    if (!resolved) return { cycle_day: null, cycle_phase: null };

    return { cycle_day: resolved.cycleDay, cycle_phase: resolved.phase };
  } catch {
    return { cycle_day: null, cycle_phase: null };
  }
}

function rowFromPoint(
  userId: string,
  p: HealthDataPoint,
  cycleDay: number | null,
  cyclePhase: string | null,
  nowIso: string,
): Record<string, unknown> {
  const recordedDate = p.startDate.split("T")[0]!;
  const category = categoryForMetric(p.type);
  const valueNum = typeof p.value === "number" ? p.value : null;
  const valueText = typeof p.value === "string" ? p.value : null;

  return {
    user_id: userId,
    category,
    data_type: p.type,
    value_numeric: valueNum,
    value_text: valueText,
    unit: p.unit || "",
    recorded_date: recordedDate,
    start_time: p.startDate,
    end_time: p.endDate,
    source: p.source,
    source_device: p.sourceDevice ?? null,
    source_app: p.source === "healthkit" ? "Apple Health" : "Health Connect",
    cycle_day: cycleDay,
    cycle_phase: cyclePhase,
    is_aggregated: Boolean(p.isAggregated),
    raw_data: { display: displayValue(p) },
    updated_at: nowIso,
  };
}

export interface SyncHealthDataResult {
  synced: number;
  errors: number;
  skipped: number;
  fetched: number;
  /** 最近一次批量 upsert 失败时的 PostgREST 信息（便于排查） */
  errorMessage?: string;
}

/** 全量同步：最多回溯约 5 年；超过则均匀抽样，避免单次写入过大。 */
const SYNC_LOOKBACK_DAYS = 365 * 5;
/** 写入 health_records 前，本机样本条数上限（跨类型合计）。 */
const MAX_SYNC_HEALTH_POINTS = 12_000;

/**
 * 在长时间跨度下控制样本量：优先保留近 90 天全量，更早数据均匀抽样。
 */
function limitHealthPointsTimeline(points: HealthDataPoint[], maxPoints: number): HealthDataPoint[] {
  const deduped = dedupeHealthPoints(points);
  if (deduped.length <= maxPoints) return deduped;

  const recentCutoff = new Date();
  recentCutoff.setDate(recentCutoff.getDate() - 90);
  const cutoffKey = recentCutoff.toISOString().slice(0, 10);

  const recent: HealthDataPoint[] = [];
  const older: HealthDataPoint[] = [];
  for (const p of deduped) {
    const day = p.startDate.slice(0, 10);
    if (day >= cutoffKey) recent.push(p);
    else older.push(p);
  }

  const recentDeduped = dedupeHealthPoints(recent);
  let budget = maxPoints - recentDeduped.length;

  if (budget <= 0) {
    return sampleUniformTimeline(recentDeduped, maxPoints);
  }

  const olderSampled = older.length <= budget ? older : sampleUniformTimeline(older, budget);
  return dedupeHealthPoints([...recentDeduped, ...olderSampled]);
}

function sampleUniformTimeline(points: HealthDataPoint[], maxPoints: number): HealthDataPoint[] {
  if (points.length <= maxPoints) return points;
  const sorted = [...points].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const picked: HealthDataPoint[] = [];
  const n = sorted.length;
  for (let k = 0; k < maxPoints; k++) {
    const idx = Math.floor((k * (n - 1)) / Math.max(1, maxPoints - 1));
    picked.push(sorted[idx]!);
  }
  return picked;
}

function dedupeHealthPoints(points: HealthDataPoint[]): HealthDataPoint[] {
  const m = new Map<string, HealthDataPoint>();
  for (const p of points) {
    const k = `${p.type}|${p.startDate}|${p.source}`;
    m.set(k, p);
  }
  return [...m.values()];
}

/** 同一批 upsert 内不能有相同冲突键，否则 Postgres 报「cannot affect row a second time」。 */
function dedupeHealthRecordRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const map = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const st = String(r.start_time ?? "");
    const key = `${r.user_id}|${r.recorded_date}|${r.data_type}|${r.source}|${st}`;
    map.set(key, r);
  }
  return [...map.values()];
}

const UPSERT_CHUNK = 80;
const HR_CONFLICT = "user_id,recorded_date,data_type,source,start_time_dedup";

/**
 * Push HealthKit / Health Connect samples into `health_records` + append `health_sync_log`.
 */
export async function syncHealthData(userId: string): Promise<SyncHealthDataResult> {
  const syncStart = Date.now();
  let errors = 0;
  let fetched = 0;

  const nowIso = new Date().toISOString();
  const { cycle_day, cycle_phase } = await fetchCycleContext(userId);

  const { count: priorSyncs } = await supabase
    .from("health_sync_log")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId);

  const syncType = (priorSyncs ?? 0) === 0 ? "full" : "incremental";

  try {
    const payload = await fetchRecentHealthData({ lookbackDays: SYNC_LOOKBACK_DAYS });
    const rawPoints = flattenHealthPayload(payload);
    const points = limitHealthPointsTimeline(rawPoints, MAX_SYNC_HEALTH_POINTS);
    fetched = rawPoints.length;

    const types = [...new Set(points.map((p) => p.type))];
    const dates = points.map((p) => p.startDate.split("T")[0]!).filter(Boolean);
    const rangeStart = dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
    const rangeEnd = dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null;

    const primarySource =
      points.some((p) => p.source === "health_connect") && !points.some((p) => p.source === "healthkit")
        ? "health_connect"
        : "healthkit";

    const rows = dedupeHealthRecordRows(
      points.map((p) => rowFromPoint(userId, p, cycle_day, cycle_phase, nowIso)),
    );

    let okRows = 0;
    let lastUpsertError: string | undefined;
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const chunk = rows.slice(i, i + UPSERT_CHUNK);
      if (chunk.length === 0) continue;
      const { error } = await supabase.from("health_records").upsert(chunk, {
        onConflict: HR_CONFLICT,
      });
      if (error) {
        lastUpsertError = error.message;
        console.warn("[healthSync] batch upsert:", error.message, error);
        errors += chunk.length;
      } else {
        okRows += chunk.length;
      }
    }

    const status =
      errors > 0 && okRows === 0 ? "failed" : errors > 0 ? "partial" : "completed";

    const { error: logErr } = await supabase.from("health_sync_log").insert({
      user_id: userId,
      source: primarySource,
      sync_type: syncType,
      data_types_requested: types,
      date_range_start: rangeStart,
      date_range_end: rangeEnd,
      status,
      records_fetched: fetched,
      records_inserted: okRows,
      records_skipped: 0,
      records_failed: errors,
      completed_at: new Date().toISOString(),
      duration_ms: Date.now() - syncStart,
    });
    if (logErr) {
      console.warn("[healthSync] health_sync_log insert:", logErr.message);
    }

    return {
      synced: okRows,
      errors,
      skipped: 0,
      fetched,
      errorMessage: lastUpsertError,
    };
  } catch (e) {
    console.warn("[healthSync] failed", e);
    errors += 1;
    await supabase.from("health_sync_log").insert({
      user_id: userId,
      source: "healthkit",
      sync_type: syncType,
      data_types_requested: [],
      status: "failed",
      records_fetched: fetched,
      records_inserted: 0,
      records_skipped: 0,
      records_failed: errors,
      error_message: e instanceof Error ? e.message : String(e),
      completed_at: new Date().toISOString(),
      duration_ms: Date.now() - syncStart,
    });
    return {
      synced: 0,
      errors,
      skipped: 0,
      fetched,
      errorMessage: e instanceof Error ? e.message : String(e),
    };
  }
}
