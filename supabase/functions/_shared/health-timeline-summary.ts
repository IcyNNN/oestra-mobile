/**
 * Shared hierarchical timeline summary (client mirror: src/lib/healthTimelineSummary.ts).
 */

export interface HealthSummaryRow {
  recorded_date: string;
  category?: string;
  data_type: string;
  value_numeric: number | null;
  value_text: string | null;
}

type Tier = "day" | "week" | "month" | "year";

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

function weekStartMonday(d: Date): Date {
  const out = new Date(d);
  const day = out.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  out.setDate(out.getDate() + diff);
  out.setHours(0, 0, 0, 0);
  return out;
}

function daysBetween(a: Date, b: Date): number {
  return Math.floor((b.getTime() - a.getTime()) / 86400000);
}

function bucketForDate(dateStr: string, today: Date): { tier: Tier; key: string; label: string } | null {
  const d = parseLocalDate(dateStr);
  if (!d) return null;
  const todayMid = new Date(today);
  todayMid.setHours(0, 0, 0, 0);
  d.setHours(0, 0, 0, 0);
  const daysAgo = daysBetween(d, todayMid);

  if (daysAgo <= 7) {
    return { tier: "day", key: dateStr.slice(0, 10), label: dateStr.slice(0, 10) };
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
  return { tier: "year", key: y, label: y };
}

function aggregateRowsDetailed(rows: HealthSummaryRow[], detailed: boolean): string {
  const byType = new Map<string, { nums: number[]; texts: string[] }>();
  for (const r of rows) {
    if (!byType.has(r.data_type)) byType.set(r.data_type, { nums: [], texts: [] });
    const b = byType.get(r.data_type)!;
    if (r.value_numeric != null && Number.isFinite(r.value_numeric)) b.nums.push(r.value_numeric);
    if (r.value_text) b.texts.push(r.value_text);
  }
  const parts: string[] = [];
  for (const [dt, { nums, texts }] of byType) {
    if (nums.length > 0) {
      const avg = nums.reduce((a, c) => a + c, 0) / nums.length;
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      if (detailed && nums.length <= 6) {
        parts.push(`${dt}: samples=[${nums.map((n) => n.toFixed(2)).join(", ")}]`);
      } else {
        parts.push(`${dt}: n=${nums.length}, avg≈${avg.toFixed(2)}, min≈${min.toFixed(2)}, max≈${max.toFixed(2)}`);
      }
    } else if (texts.length > 0) {
      const uniq = [...new Set(texts)].slice(0, detailed ? 8 : 5).join(" / ");
      parts.push(`${dt}: ${uniq}`);
    }
  }
  return parts.join(" | ");
}

export function buildHierarchicalTimelineSummary(
  rows: HealthSummaryRow[],
  today: Date = new Date(),
): string {
  const days = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const weeks = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const months = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const years = new Map<string, { label: string; rows: HealthSummaryRow[] }>();

  const dates = rows.map((r) => r.recorded_date).filter(Boolean).sort();

  for (const r of rows) {
    const bucket = bucketForDate(r.recorded_date, today);
    if (!bucket) continue;
    const store =
      bucket.tier === "day" ? days : bucket.tier === "week" ? weeks : bucket.tier === "month" ? months : years;
    if (!store.has(bucket.key)) store.set(bucket.key, { label: bucket.label, rows: [] });
    store.get(bucket.key)!.rows.push(r);
  }

  const lines: string[] = [];
  const newest = dates.length ? dates[dates.length - 1] : null;
  const oldest = dates.length ? dates[0] : null;
  lines.push(
    "结构：倒叙（新→旧）。最近 7 天逐日；8–30 天按自然周；31–365 天前按月；更早按年。越近越细。",
  );
  if (newest && oldest) {
    lines.push(`数据跨度：${oldest} ～ ${newest}（${rows.length} 条样本）`);
  }

  lines.push("\n【最近 7 天 · 逐日 · 由近到远】");
  const dayKeys = [...days.keys()].sort().reverse();
  if (dayKeys.length === 0) lines.push("（该时段无记录）");
  for (const key of dayKeys) {
    const b = days.get(key)!;
    const agg = aggregateRowsDetailed(b.rows, true);
    if (agg) lines.push(`${b.label}（${b.rows.length}条）→ ${agg}`);
  }

  lines.push("\n【最近一个月（8–30 天）· 按周 · 由近到远】");
  const weekKeys = [...weeks.keys()].sort().reverse();
  if (weekKeys.length === 0) lines.push("（该时段无记录）");
  for (const key of weekKeys) {
    const b = weeks.get(key)!;
    const agg = aggregateRowsDetailed(b.rows, false);
    if (agg) lines.push(`${b.label} → ${agg}`);
  }

  lines.push("\n【近一年（31–365 天前）· 按月 · 由近到远】");
  const monthKeys = [...months.keys()].sort().reverse();
  if (monthKeys.length === 0) lines.push("（该时段无记录）");
  for (const key of monthKeys) {
    const b = months.get(key)!;
    const agg = aggregateRowsDetailed(b.rows, false);
    if (agg) lines.push(`${b.label} → ${agg}`);
  }

  lines.push("\n【一年以前 · 按年 · 由近到远】");
  const yearKeys = [...years.keys()].sort().reverse();
  if (yearKeys.length === 0) lines.push("（该时段无记录）");
  for (const key of yearKeys) {
    const b = years.get(key)!;
    const agg = aggregateRowsDetailed(b.rows, false);
    if (agg) lines.push(`${b.label} → ${agg}`);
  }

  return lines.join("\n");
}

function bucketMaps(rows: HealthSummaryRow[], today: Date) {
  const days = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const weeks = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const months = new Map<string, { label: string; rows: HealthSummaryRow[] }>();
  const years = new Map<string, { label: string; rows: HealthSummaryRow[] }>();

  for (const r of rows) {
    const bucket = bucketForDate(r.recorded_date, today);
    if (!bucket) continue;
    const store =
      bucket.tier === "day" ? days : bucket.tier === "week" ? weeks : bucket.tier === "month" ? months : years;
    if (!store.has(bucket.key)) store.set(bucket.key, { label: bucket.label, rows: [] });
    store.get(bucket.key)!.rows.push(r);
  }

  return { days, weeks, months, years };
}

function metricsToBullets(rows: HealthSummaryRow[], detailed: boolean): string[] {
  const agg = aggregateRowsDetailed(rows, detailed);
  if (!agg) return [];
  return agg.split(" | ").map((line) => `- ${line.trim()}`);
}

/** Deterministic reverse-chronological Markdown skeleton for the storybook. */
export function buildStorybookOutlineMarkdown(
  rows: HealthSummaryRow[],
  today: Date = new Date(),
): string {
  const { days, weeks, months, years } = bucketMaps(rows, today);
  const dates = rows.map((r) => r.recorded_date).filter(Boolean).sort();
  const newest = dates.length ? dates[dates.length - 1] : isoDate(today);
  const oldest = dates.length ? dates[0] : newest;

  const lines: string[] = [
    "这是一本从最近的日子写起、慢慢退向更早岁月的《身体时间轴之书》。",
    `数据跨度 ${oldest} ～ ${newest}，共 ${rows.length} 条健康记录参与书写。`,
    "",
  ];

  const dayKeys = [...days.keys()].sort().reverse();
  if (dayKeys.length > 0) {
    lines.push("### 最近七天（由近到远）", "");
    for (const key of dayKeys) {
      const b = days.get(key)!;
      lines.push(`## ${b.label}`);
      const bullets = metricsToBullets(b.rows, true);
      lines.push(...(bullets.length ? bullets : ["- （当日暂无可汇总指标）"]), "");
    }
  }

  const weekKeys = [...weeks.keys()].sort().reverse();
  if (weekKeys.length > 0) {
    lines.push("### 近一个月 · 按周", "");
    for (const key of weekKeys) {
      const b = weeks.get(key)!;
      lines.push(`## 周 ${b.label}`);
      const bullets = metricsToBullets(b.rows, false);
      lines.push(...(bullets.length ? bullets : ["- （该周暂无可汇总指标）"]), "");
    }
  }

  const monthKeys = [...months.keys()].sort().reverse();
  if (monthKeys.length > 0) {
    lines.push("### 近一年 · 按月", "");
    for (const key of monthKeys) {
      const b = months.get(key)!;
      lines.push(`## 月 ${b.label}`);
      const bullets = metricsToBullets(b.rows, false);
      lines.push(...(bullets.length ? bullets : ["- （该月暂无可汇总指标）"]), "");
    }
  }

  const yearKeys = [...years.keys()].sort().reverse();
  if (yearKeys.length > 0) {
    lines.push("### 更早 · 按年", "");
    for (const key of yearKeys) {
      const b = years.get(key)!;
      lines.push(`## 年 ${b.label}`);
      const bullets = metricsToBullets(b.rows, false);
      lines.push(...(bullets.length ? bullets : ["- （该年暂无可汇总指标）"]), "");
    }
  }

  lines.push("## 尾声", "", "随着你持续同步健康数据，更近的章节会变得更细，更远的章节会慢慢累厚。");
  return lines.join("\n");
}

function extractH2Headings(md: string): string[] {
  return md
    .split("\n")
    .filter((line) => line.startsWith("## "))
    .map((line) => line.trim());
}

/** Keep AI narrative only if heading order matches the deterministic outline. */
export function mergeStorybookWithOutline(outline: string, aiMd: string): string {
  const expected = extractH2Headings(outline);
  const actual = extractH2Headings(aiMd);
  if (expected.length === 0) return aiMd || outline;
  if (expected.length !== actual.length) return outline;
  for (let i = 0; i < expected.length; i += 1) {
    if (expected[i] !== actual[i]) return outline;
  }
  return aiMd;
}
