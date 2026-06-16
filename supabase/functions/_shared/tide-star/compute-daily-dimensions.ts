// @ts-nocheck
/** Shared Tide Star compute + upsert (used by calculate-dimensions + chat pipeline). */

import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {
  overallEnergy,
  scoreCycle,
  scoreMood,
  scoreMovement,
  scoreNutrition,
  scoreSleepFromHours,
  type CycleContext,
  type DimensionKey,
} from "./scoring.ts";

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function parseJsonFromHaiku(text: string): Record<string, unknown> {
  const t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/m.exec(t);
  const inner = fence ? fence[1]!.trim() : t;
  return JSON.parse(inner);
}

function readLegacyOverrides(
  existing: Record<string, unknown> | null,
  keys: DimensionKey[],
): Partial<Record<DimensionKey, number>> | undefined {
  if (!existing) return undefined;
  const out: Partial<Record<DimensionKey, number>> = {};
  let any = false;
  for (const key of keys) {
    const prev = existing[`${key}_score`];
    if (prev != null && Number.isFinite(Number(prev))) {
      out[key] = Number(prev);
      any = true;
    }
  }
  return any ? out : undefined;
}

function subjectiveSleepHours(symptom: string, severity: number | null): number | null {
  const t = symptom.toLowerCase();
  if (/失眠|睡不着|几乎没睡|没睡|通宵/.test(t)) return 4;
  if (/很差|糟糕|浅|易醒|多梦|bad|poor|insomnia/i.test(t)) return 5;
  if (/一般|还行|凑合/.test(t)) return 6;
  if (/不错|挺好|睡得香|很好|good/i.test(t)) return 7.5;
  if (severity != null && severity >= 1 && severity <= 5) {
    return 4.5 + severity * 0.6;
  }
  return null;
}

export async function computeAndUpsertDailyDimensions(
  admin: SupabaseClient,
  userId: string,
  targetDate: string,
  options?: { force?: boolean; anthropicKey?: string | null },
): Promise<Record<string, unknown> | null> {
  const force = options?.force === true;
  const anthropicKey = options?.anthropicKey ?? Deno.env.get("ANTHROPIC_API_KEY");

  const { data: existing } = await admin
    .from("daily_dimensions")
    .select("*")
    .eq("user_id", userId)
    .eq("date", targetDate)
    .maybeSingle();

  if (existing && !force) {
    return existing as Record<string, unknown>;
  }

  const [{ data: hp }, { data: lastCycle }] = await Promise.all([
    admin.from("hormone_profiles").select("*").eq("user_id", userId).maybeSingle(),
    admin
      .from("cycle_logs")
      .select("period_start")
      .eq("user_id", userId)
      .not("period_start", "is", null)
      .order("period_start", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const typicalCycleLength = (hp?.typical_cycle_length_days as number) || 28;
  const typicalPeriodLength = (hp?.typical_period_length_days as number) || 5;
  let cycleDay = 1;
  let cyclePhase = "follicular";
  if (lastCycle?.period_start) {
    const ps = String(lastCycle.period_start).slice(0, 10);
    const start = new Date(ps + "T12:00:00Z");
    const today = new Date(targetDate + "T12:00:00Z");
    const raw = Math.floor((today.getTime() - start.getTime()) / 86400000) + 1;
    cycleDay = ((raw - 1) % typicalCycleLength) + 1;
    const bleed = typicalPeriodLength;
    const ovDay = Math.min(Math.max(bleed + 3, typicalCycleLength - 14), typicalCycleLength - 10);
    if (cycleDay <= bleed) cyclePhase = "menstrual";
    else if (cycleDay < ovDay - 1) cyclePhase = "follicular";
    else if (cycleDay <= ovDay + 1) cyclePhase = "ovulation";
    else cyclePhase = "luteal";
  }

  const cycleCtx: CycleContext = {
    cycleDay,
    cyclePhase,
    typicalCycleLength,
    typicalPeriodLength,
  };

  const [{ data: healthRows }, { data: symptomRows }, { data: hrvHistory }] = await Promise.all([
    admin
      .from("health_records")
      .select("*")
      .eq("user_id", userId)
      .eq("recorded_date", targetDate),
    admin
      .from("symptom_logs")
      .select("*")
      .eq("user_id", userId)
      .eq("logged_on", targetDate)
      .order("created_at", { ascending: true }),
    admin
      .from("health_records")
      .select("value_numeric, recorded_date")
      .eq("user_id", userId)
      .eq("data_type", "hrv")
      .gte("recorded_date", shiftDate(targetDate, -30))
      .lte("recorded_date", targetDate),
  ]);

  const rows = healthRows ?? [];
  const symptoms = symptomRows ?? [];
  const chatSymptoms = symptoms.filter((s) => s.source === "ai_extracted");
  const manualSymptoms = symptoms.filter((s) => s.source !== "ai_extracted");

  const todayHrv = rows.find((r) => r.data_type === "hrv");
  const todayHrvVal = num(todayHrv?.value_numeric);
  const hrvVals = (hrvHistory ?? []).map((r) => num(r.value_numeric)).filter((n): n is number => n != null);
  const hrvAvg = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
  const hrvVsAvg =
    todayHrvVal != null && hrvAvg != null && hrvAvg > 0
      ? ((todayHrvVal - hrvAvg) / hrvAvg) * 100
      : null;

  function buildScores(
    pool: typeof symptoms,
    mode: "baseline" | "full",
  ): { scores: Record<DimensionKey, number | null>; breakdown: Record<string, unknown> } {
    const activeSymptoms = pool
      .filter((s) => s.log_type === "symptom")
      .map((s) => String(s.symptom || "").trim())
      .filter(Boolean);

    const sleepRow = rows.find((r) => r.data_type === "sleep");
    let sleepHours = num(sleepRow?.value_numeric);
    let sleepDataSource = sleepHours != null ? "healthkit" : "none";
    if (sleepHours == null && mode === "full") {
      const sleepLogs = pool.filter((s) => s.log_type === "sleep");
      const sleepLog = sleepLogs[sleepLogs.length - 1];
      if (sleepLog) {
        const inferred = subjectiveSleepHours(
          String(sleepLog.symptom || sleepLog.notes || ""),
          num(sleepLog.severity),
        );
        if (inferred != null) {
          sleepHours = inferred;
          sleepDataSource = "ai_extracted";
        }
      }
    }

    const stepsRow = rows.find((r) => r.data_type === "steps");
    const steps = num(stepsRow?.value_numeric);
    const activeRow = rows.find((r) => r.data_type === "active_energy");
    const activeCal = num(activeRow?.value_numeric);

    const cycleResult = scoreCycle(cycleCtx, activeSymptoms);
    const sleepResult = scoreSleepFromHours(sleepHours, null, null);
    if (sleepResult.breakdown) sleepResult.breakdown.data_source = sleepDataSource;
    const movementResult = scoreMovement(steps, activeCal, cycleCtx);

    let waterMl: number | null = null;
    let caffeineMg: number | null = null;
    let cravings: boolean | null = null;
    if (mode === "full") {
      for (const s of pool) {
        const note = String(s.notes || s.symptom || "").toLowerCase();
        if (/水|water|ml|喝/.test(note)) waterMl = waterMl ?? 1200;
        if (/咖啡|caffeine|茶/.test(note)) caffeineMg = caffeineMg ?? 250;
        if (/暴食|craving|馋|想吃/.test(note)) cravings = true;
      }
    }
    const nutritionResult = scoreNutrition(waterMl, caffeineMg, cravings);

    const moodLogs = mode === "full" ? pool.filter((s) => s.log_type === "mood") : [];
    const moodLog = moodLogs[moodLogs.length - 1];
    const moodLabel = moodLog ? String(moodLog.symptom || "").trim() || null : null;
    const energyLogs = mode === "full" ? pool.filter((s) => s.log_type === "energy") : [];
    const energyLog = energyLogs[energyLogs.length - 1];
    const energyLevel = num(energyLog?.severity) ?? (energyLog ? num(energyLog.symptom) : null);

    const moodResult = scoreMood(moodLabel, energyLevel, hrvVsAvg);

    return {
      scores: {
        cycle: cycleResult.score,
        sleep: sleepResult.score,
        movement: movementResult.score,
        nutrition: nutritionResult.score,
        mood: moodResult.score,
      },
      breakdown: {
        cycle: cycleResult.breakdown,
        sleep: sleepResult.breakdown,
        movement: movementResult.breakdown,
        nutrition: nutritionResult.breakdown,
        mood: moodResult.breakdown,
      },
    };
  }

  const baseline = buildScores(manualSymptoms, "baseline");
  const full = buildScores(symptoms, "full");
  const scores = full.scores;
  const breakdown = {
    ...full.breakdown,
    baseline: baseline.scores,
    chat_extractions: chatSymptoms.length,
  };
  const overall = overallEnergy(scores);

  let star_description: string | null = null;
  let daily_insight: string | null = null;
  let cross_dimension_insight: string | null = null;
  let lucky_note: string | null = null;

  if (anthropicKey) {
    const textPrompt = `你是Oestra的五维能量分析器。基于以下评分生成3段文字（中文）。

五维评分：
- 周期: ${scores.cycle ?? "无"}/5
- 睡眠: ${scores.sleep ?? "无"}/5
- 运动: ${scores.movement ?? "无"}/5
- 饮食: ${scores.nutrition ?? "无"}/5
- 心情: ${scores.mood ?? "无"}/5

综合能量: ${overall ?? "无"}/5
周期: ${cyclePhase} Day ${cycleDay}
详细数据: ${JSON.stringify(breakdown).slice(0, 4000)}

请生成纯JSON：
{
  "star_description": "一句话20字内诗意描述今天的五芒星形状",
  "daily_insight": "40字内今天最重要的跨维度洞察",
  "cross_dimension_insight": "60字内维度间关联，无明显则null",
  "lucky_note": "今日幸运签：fortune cookie风格，温暖简短，30字内，不要引号"
}
只返回JSON。`;

    try {
      const ar = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": anthropicKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: Deno.env.get("ANTHROPIC_HAIKU_MODEL") ?? "claude-3-5-haiku-20241022",
          max_tokens: 512,
          messages: [{ role: "user", content: textPrompt }],
        }),
      });
      const aiData = await ar.json();
      if (ar.ok) {
        const tb = aiData?.content?.find((b: { type?: string }) => b?.type === "text");
        const parsed = parseJsonFromHaiku(String(tb?.text ?? "{}"));
        star_description = String(parsed.star_description ?? "") || null;
        daily_insight = String(parsed.daily_insight ?? "") || null;
        lucky_note = String(parsed.lucky_note ?? "") || null;
        const cross = parsed.cross_dimension_insight;
        cross_dimension_insight =
          cross == null || String(cross).toLowerCase() === "null" ? null : String(cross);
      }
    } catch (e) {
      console.warn("Haiku text generation failed", e);
    }
  }

  if (!star_description) {
    star_description = overall != null ? `今天的能量形状约在 ${overall.toFixed(1)} 分。` : "记录第一天，点亮你的星星。";
  }

  const fallbackLuckyNotes = [
    "今天适合对自己温柔一点，小进步也算数。",
    "放慢半拍，身体会记得你的体贴。",
    "把一件小事做完，就足够值得开心。",
    "相信周期的节律，你不必一直冲刺。",
    "睡个好觉，明天会更清晰。",
  ];
  if (!lucky_note) {
    const idx =
      Math.abs(
        Array.from(`${userId}:${targetDate}:${cyclePhase}`).reduce((a, c) => a + c.charCodeAt(0), 0),
      ) % fallbackLuckyNotes.length;
    lucky_note = fallbackLuckyNotes[idx] ?? fallbackLuckyNotes[0]!;
  }

  const dimensionKeys: DimensionKey[] = ["cycle", "sleep", "movement", "nutrition", "mood"];
  const breakdownObj = (existing?.score_breakdown as Record<string, unknown> | null) ?? {};
  const userOverrides =
    breakdownObj.user_overrides && typeof breakdownObj.user_overrides === "object"
      ? (breakdownObj.user_overrides as Partial<Record<DimensionKey, number>>)
      : null;
  const userAdjusted = Boolean(existing?.user_adjusted);

  const displayScores: Record<DimensionKey, number | null> = { ...scores };
  if (userOverrides) {
    for (const key of dimensionKeys) {
      const override = userOverrides[key];
      if (override != null && Number.isFinite(Number(override))) {
        displayScores[key] = Number(override);
      }
    }
  } else if (userAdjusted && existing) {
    for (const key of dimensionKeys) {
      const col = `${key}_score` as keyof typeof existing;
      const prev = existing[col];
      if (prev != null && Number.isFinite(Number(prev))) {
        displayScores[key] = Number(prev);
      }
    }
  }
  const displayOverall = overallEnergy(displayScores);
  const nowIso = new Date().toISOString();

  const row = {
    user_id: userId,
    date: targetDate,
    cycle_score: displayScores.cycle,
    sleep_score: displayScores.sleep,
    movement_score: displayScores.movement,
    nutrition_score: displayScores.nutrition,
    mood_score: displayScores.mood,
    overall_energy: displayOverall,
    ai_cycle_score: baseline.scores.cycle,
    ai_sleep_score: baseline.scores.sleep,
    ai_movement_score: baseline.scores.movement,
    ai_nutrition_score: baseline.scores.nutrition,
    ai_mood_score: baseline.scores.mood,
    user_adjusted: userAdjusted,
    score_breakdown: {
      ...breakdown,
      user_overrides: userOverrides ?? (userAdjusted ? readLegacyOverrides(existing, dimensionKeys) : undefined),
    },
    daily_insight,
    star_description,
    cross_dimension_insight,
    lucky_note,
    cycle_day: cycleDay,
    cycle_phase: cyclePhase,
    generated_at: existing?.generated_at ?? nowIso,
    updated_at: nowIso,
  };

  const { data: upserted, error: upErr } = await admin
    .from("daily_dimensions")
    .upsert(row, { onConflict: "user_id,date" })
    .select("*")
    .single();

  if (upErr) {
    console.error("daily_dimensions upsert:", upErr);
    throw new Error(upErr.message);
  }

  return upserted as Record<string, unknown>;
}
