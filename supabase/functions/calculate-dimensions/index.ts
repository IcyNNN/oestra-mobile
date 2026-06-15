// @ts-nocheck
/**
 * Tide Star: compute daily five-dimension scores → daily_dimensions.
 * Deploy: npm run deploy:calculate-dimensions
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";
import {
  overallEnergy,
  scoreCycle,
  scoreMood,
  scoreMovement,
  scoreNutrition,
  scoreSleepFromHours,
  type CycleContext,
  type DimensionKey,
} from "../_shared/tide-star/scoring.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function utcToday(): string {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function parseJsonFromHaiku(text: string): Record<string, unknown> {
  const t = text.trim();
  const fence = /^```(?:json)?\s*([\s\S]*?)```$/m.exec(t);
  const inner = fence ? fence[1]!.trim() : t;
  return JSON.parse(inner);
}

function num(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !serviceKey || !anonKey) {
    return json({ error: "Missing Supabase env" }, 500);
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return json({ error: "Unauthorized" }, 401);

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authErr,
  } = await userClient.auth.getUser();
  if (authErr || !user) return json({ error: "Unauthorized" }, 401);

  let body: { date?: string } = {};
  try {
    body = await req.json();
  } catch {
    /* empty */
  }
  const targetDate = (body.date ?? utcToday()).slice(0, 10);
  const admin = createClient(supabaseUrl, serviceKey);

  const { data: existing } = await admin
    .from("daily_dimensions")
    .select("*")
    .eq("user_id", user.id)
    .eq("date", targetDate)
    .maybeSingle();

  if (existing && !existing.user_adjusted) {
    return json(existing);
  }

  const [{ data: hp }, { data: lastCycle }] = await Promise.all([
    admin.from("hormone_profiles").select("*").eq("user_id", user.id).maybeSingle(),
    admin
      .from("cycle_logs")
      .select("period_start")
      .eq("user_id", user.id)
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
    const cyclesRolled = Math.floor((raw - 1) / typicalCycleLength);
    cycleDay = ((raw - 1) % typicalCycleLength) + 1;
    const bleed = typicalPeriodLength;
    const ovDay = Math.min(Math.max(bleed + 3, typicalCycleLength - 14), typicalCycleLength - 10);
    if (cycleDay <= bleed) cyclePhase = "menstrual";
    else if (cycleDay < ovDay - 1) cyclePhase = "follicular";
    else if (cycleDay <= ovDay + 1) cyclePhase = "ovulation";
    else cyclePhase = "luteal";
    void cyclesRolled;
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
      .eq("user_id", user.id)
      .eq("recorded_date", targetDate),
    admin
      .from("symptom_logs")
      .select("*")
      .eq("user_id", user.id)
      .eq("logged_on", targetDate),
    admin
      .from("health_records")
      .select("value_numeric, recorded_date")
      .eq("user_id", user.id)
      .eq("data_type", "hrv")
      .gte("recorded_date", shiftDate(targetDate, -30))
      .lte("recorded_date", targetDate),
  ]);

  const rows = healthRows ?? [];
  const symptoms = symptomRows ?? [];

  const activeSymptoms = symptoms
    .filter((s) => s.log_type === "symptom" || s.symptom)
    .map((s) => String(s.symptom || s.notes || "").trim())
    .filter(Boolean);

  const sleepRow = rows.find((r) => r.data_type === "sleep");
  const sleepHours = num(sleepRow?.value_numeric);
  const stepsRow = rows.find((r) => r.data_type === "steps");
  const steps = num(stepsRow?.value_numeric);
  const activeRow = rows.find((r) => r.data_type === "active_energy");
  const activeCal = num(activeRow?.value_numeric);

  const cycleResult = scoreCycle(cycleCtx, activeSymptoms);
  const sleepResult = scoreSleepFromHours(sleepHours, null, null);
  const movementResult = scoreMovement(steps, activeCal, cycleCtx);

  let waterMl: number | null = null;
  let caffeineMg: number | null = null;
  let cravings: boolean | null = null;
  for (const s of symptoms) {
    const note = String(s.notes || s.symptom || "").toLowerCase();
    if (/水|water|ml/.test(note)) waterMl = waterMl ?? 1200;
    if (/咖啡|caffeine/.test(note)) caffeineMg = 250;
    if (/暴食|craving|馋/.test(note)) cravings = true;
  }
  const nutritionResult = scoreNutrition(waterMl, caffeineMg, cravings);

  const moodLog = symptoms.find((s) => s.log_type === "mood");
  const moodLabel = moodLog ? String(moodLog.symptom || moodLog.notes || "") : null;
  const energyLog = symptoms.find((s) => s.log_type === "energy");
  const energyLevel = num(energyLog?.severity) ?? num(energyLog?.symptom);

  const todayHrv = rows.find((r) => r.data_type === "hrv");
  const todayHrvVal = num(todayHrv?.value_numeric);
  const hrvVals = (hrvHistory ?? []).map((r) => num(r.value_numeric)).filter((n): n is number => n != null);
  const hrvAvg = hrvVals.length ? hrvVals.reduce((a, b) => a + b, 0) / hrvVals.length : null;
  const hrvVsAvg =
    todayHrvVal != null && hrvAvg != null && hrvAvg > 0
      ? ((todayHrvVal - hrvAvg) / hrvAvg) * 100
      : null;

  const moodResult = scoreMood(moodLabel, energyLevel, hrvVsAvg);

  const scores: Record<DimensionKey, number | null> = {
    cycle: cycleResult.score,
    sleep: sleepResult.score,
    movement: movementResult.score,
    nutrition: nutritionResult.score,
    mood: moodResult.score,
  };

  const breakdown = {
    cycle: cycleResult.breakdown,
    sleep: sleepResult.breakdown,
    movement: movementResult.breakdown,
    nutrition: nutritionResult.breakdown,
    mood: moodResult.breakdown,
  };

  const overall = overallEnergy(scores);

  let star_description: string | null = null;
  let daily_insight: string | null = null;
  let cross_dimension_insight: string | null = null;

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
  "cross_dimension_insight": "60字内维度间关联，无明显则null"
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

  const nowIso = new Date().toISOString();
  const row = {
    user_id: user.id,
    date: targetDate,
    cycle_score: scores.cycle,
    sleep_score: scores.sleep,
    movement_score: scores.movement,
    nutrition_score: scores.nutrition,
    mood_score: scores.mood,
    overall_energy: overall,
    ai_cycle_score: scores.cycle,
    ai_sleep_score: scores.sleep,
    ai_movement_score: scores.movement,
    ai_nutrition_score: scores.nutrition,
    ai_mood_score: scores.mood,
    user_adjusted: false,
    score_breakdown: breakdown,
    daily_insight,
    star_description,
    cross_dimension_insight,
    cycle_day: cycleDay,
    cycle_phase: cyclePhase,
    generated_at: nowIso,
    updated_at: nowIso,
  };

  const { data: upserted, error: upErr } = await admin
    .from("daily_dimensions")
    .upsert(row, { onConflict: "user_id,date" })
    .select("*")
    .single();

  if (upErr) {
    console.error("daily_dimensions upsert:", upErr);
    return json({ error: upErr.message }, 500);
  }

  return json(upserted);
});

function shiftDate(iso: string, deltaDays: number): string {
  const d = new Date(iso + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}
