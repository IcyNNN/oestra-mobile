/**
 * Hierarchical health timeline summary for storybook generation.
 * Reverse-chronological tiers: last 30d by week, 31–365d by month, older by year.
 */

export interface HealthSummaryRow {
  recorded_date: string;
  category?: string;
  data_type: string;
  value_numeric: number | null;
  value_text: string | null;
}

type Tier = "week" | "month" | "year";

function parseLocalDate(isoDate: string): Date | null {
  const part = isoDate.trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(part);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** Monday of the calendar week containing `d` (local). */
function weekStartMonday(d: Date): Date {
  const out = new Date(d);
  const day = out.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  out.setDate(out.getDate() + diff);
  out.setHours(0, 0, 0, 0);
  return out;
}

function daysBetween(a: Date, b: Date): number {
  const ms = b.getTime() - a.getTime();
  return Math.floor(ms / 86400000);
}

function bucketForDate(dateStr: string, today: Date): { tier: Tier; key: string; label: string } | null {
  const d = parseLocalDate(dateStr);
  if (!d) return null;
  const todayMid = new Date(today);
  todayMid.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  const daysAgo = daysBetween(d, todayMid);

  if (daysAgo < 0) {
    const wk = weekStartMonday(d);
    const wkEnd = new Date(wk);
    wkEnd.setDate(wkEnd.getDate() + 6);
    const key = isoDate(wk);
    return { tier: "week", key, label: `${key}～${isoDate(wkEnd)}` };
  }
  if (daysAgo <= 30) {
    const wk = weekStartMonday(d);
    const wkEnd = new Date(wk);
    wkEnd.setDate(wkEnd.getDate() + 6);
    const key = isoDate(wk);
    return { tier: "week", key, label: `${key}～${isoDate(wkEnd)}` };
  }
  if (daysAgo <= 365) {
    const ym = dateStr.slice(0, 7);
    return { tier: "month", key: ym, label: ym };
  }
  const y = dateStr.slice(0, 4);
  return { tier: "year", key: y, label: `${y}` };
}

function aggregateRowsStructured(rows: HealthSummaryRow[]): MetricSummary[] {
  const byType = new Map<string, { nums: number[]; texts: string[] }>();
  for (const r of rows) {
    if (!byType.has(r.data_type)) byType.set(r.data_type, { nums: [], texts: [] });
    const b = byType.get(r.data_type)!;
    if (r.value_numeric != null && Number.isFinite(r.value_numeric)) {
      b.nums.push(r.value_numeric);
    }
    if (r.value_text) b.texts.push(r.value_text);
  }
  const out: MetricSummary[] = [];
  for (const [dataType, { nums, texts }] of byType) {
    if (nums.length > 0) {
      const avg = nums.reduce((a, c) => a + c, 0) / nums.length;
      out.push({
        dataType,
        count: nums.length,
        avg,
        min: Math.min(...nums),
        max: Math.max(...nums),
      });
    } else if (texts.length > 0) {
      out.push({
        dataType,
        count: texts.length,
        textValues: [...new Set(texts)].slice(0, 5),
      });
    }
  }
  return out.sort((a, b) => a.dataType.localeCompare(b.dataType));
}

export interface MetricSummary {
  dataType: string;
  count: number;
  avg?: number;
  min?: number;
  max?: number;
  textValues?: string[];
}

export interface TimelineBucket {
  tier: Tier;
  key: string;
  label: string;
  metrics: MetricSummary[];
  sampleCount: number;
}

export interface TimelineSection {
  tier: Tier;
  buckets: TimelineBucket[];
}

export interface HealthTimelineModel {
  sections: TimelineSection[];
  meta: TimelineSummaryMeta;
}

function bucketMapsFromRows(rows: HealthSummaryRow[], today: Date) {
  const weeks = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const months = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const years = new Map<string, { label: string; rows: HealthSummaryRow[] }>();

  for (const r of rows) {
    const bucket = bucketForDate(r.recorded_date, today);
    if (!bucket) continue;
    const store = bucket.tier === "week" ? weeks : bucket.tier === "month" ? months : years;
    if (!store.has(bucket.key)) store.set(bucket.key, { label: bucket.label, rows: [] });
    store.get(bucket.key)!.rows.push(r);
  }

  return { weeks, months, years };
}

function mapToBuckets(store: Map<string, { label: string; rows: HealthSummaryRow[] }>, tier: Tier): TimelineBucket[] {
  return [...store.keys()]
    .sort()
    .reverse()
    .map((key) => {
      const b = store.get(key)!;
      return {
        tier,
        key,
        label: b.label,
        metrics: aggregateRowsStructured(b.rows),
        sampleCount: b.rows.length,
      };
    })
    .filter((b) => b.metrics.length > 0);
}

/** Structured timeline for native UI (reverse-chronological buckets). */
export function buildHealthTimelineModel(
  rows: HealthSummaryRow[],
  today: Date = new Date(),
): HealthTimelineModel {
  const dates = rows.map((r) => r.recorded_date).filter(Boolean).sort();
  const meta: TimelineSummaryMeta = {
    newestDate: dates.length ? dates[dates.length - 1]! : null,
    oldestDate: dates.length ? dates[0]! : null,
    rowCount: rows.length,
    weekBuckets: 0,
    monthBuckets: 0,
    yearBuckets: 0,
  };

  const { weeks, months, years } = bucketMapsFromRows(rows, today);
  meta.weekBuckets = weeks.size;
  meta.monthBuckets = months.size;
  meta.yearBuckets = years.size;

  const sections: TimelineSection[] = [
    { tier: "week", buckets: mapToBuckets(weeks, "week") },
    { tier: "month", buckets: mapToBuckets(months, "month") },
    { tier: "year", buckets: mapToBuckets(years, "year") },
  ];

  return { sections, meta };
}

function aggregateRows(rows: HealthSummaryRow[]): string {
  const byType = new Map<string, { nums: number[]; texts: string[] }>();
  for (const r of rows) {
    if (!byType.has(r.data_type)) byType.set(r.data_type, { nums: [], texts: [] });
    const b = byType.get(r.data_type)!;
    if (r.value_numeric != null && Number.isFinite(r.value_numeric)) {
      b.nums.push(r.value_numeric);
    }
    if (r.value_text) b.texts.push(r.value_text);
  }
  const parts: string[] = [];
  for (const [dt, { nums, texts }] of byType) {
    if (nums.length > 0) {
      const avg = nums.reduce((a, c) => a + c, 0) / nums.length;
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      parts.push(`${dt}: n=${nums.length}, avg≈${avg.toFixed(2)}, min≈${min.toFixed(2)}, max≈${max.toFixed(2)}`);
    } else if (texts.length > 0) {
      const uniq = [...new Set(texts)].slice(0, 5).join(" / ");
      parts.push(`${dt}: ${uniq}`);
    }
  }
  return parts.join(" | ");
}

export interface TimelineSummaryMeta {
  newestDate: string | null;
  oldestDate: string | null;
  rowCount: number;
  weekBuckets: number;
  monthBuckets: number;
  yearBuckets: number;
}

export function buildHierarchicalTimelineSummary(
  rows: HealthSummaryRow[],
  today: Date = new Date(),
): { text: string; meta: TimelineSummaryMeta } {
  const dates = rows.map((r) => r.recorded_date).filter(Boolean).sort();
  const meta: TimelineSummaryMeta = {
    newestDate: dates.length ? dates[dates.length - 1]! : null,
    oldestDate: dates.length ? dates[0]! : null,
    rowCount: rows.length,
    weekBuckets: 0,
    monthBuckets: 0,
    yearBuckets: 0,
  };

  const { weeks, months, years } = bucketMapsFromRows(rows, today);

  meta.weekBuckets = weeks.size;
  meta.monthBuckets = months.size;
  meta.yearBuckets = years.size;

  const lines: string[] = [];
  lines.push(
    "结构：倒叙（新→旧）。最近 30 天按自然周展开；31–365 天前按月；更早按年。每档为 health_records 客观指标汇总。",
  );
  if (meta.newestDate && meta.oldestDate) {
    lines.push(`数据跨度：${meta.oldestDate} ～ ${meta.newestDate}（共 ${meta.rowCount} 条样本参与汇总）`);
  }

  lines.push("\n【最近一个月 · 按周 · 由近到远】");
  const weekBuckets = mapToBuckets(weeks, "week");
  if (weekBuckets.length === 0) lines.push("（该时段无记录）");
  for (const b of weekBuckets) {
    const agg = aggregateRows(
      weeks.get(b.key)!.rows,
    );
    if (agg) lines.push(`${b.label} → ${agg}`);
  }

  lines.push("\n【近一年（31–365 天前）· 按月 · 由近到远】");
  const monthBuckets = mapToBuckets(months, "month");
  if (monthBuckets.length === 0) lines.push("（该时段无记录）");
  for (const b of monthBuckets) {
    const agg = aggregateRows(months.get(b.key)!.rows);
    if (agg) lines.push(`${b.label} → ${agg}`);
  }

  lines.push("\n【一年以前 · 按年 · 由近到远】");
  const yearBuckets = mapToBuckets(years, "year");
  if (yearBuckets.length === 0) lines.push("（该时段无记录）");
  for (const b of yearBuckets) {
    const agg = aggregateRows(years.get(b.key)!.rows);
    if (agg) lines.push(`${b.label} → ${agg}`);
  }

  return { text: lines.join("\n"), meta };
}
