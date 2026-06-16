/** Rule-based Tide Star dimension scoring (v1). */

export type DimensionKey = "cycle" | "sleep" | "movement" | "nutrition" | "mood";

export interface CycleContext {
  cycleDay: number;
  cyclePhase: string;
  typicalCycleLength: number;
  typicalPeriodLength: number;
}

function clamp(n: number, min = 1, max = 5): number {
  return Math.min(max, Math.max(min, Math.round(n * 10) / 10));
}

function avg(nums: number[]): number | null {
  if (!nums.length) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

export function scoreCycle(
  ctx: CycleContext,
  activeSymptoms: string[],
): { score: number; breakdown: Record<string, unknown> } {
  let base = 3;
  const adjustments: { reason: string; delta: number }[] = [];
  const { cycleDay, cyclePhase, typicalCycleLength } = ctx;
  const lateLutealStart = Math.max(typicalCycleLength - 5, 23);

  if (cyclePhase === "menstrual") {
    if (cycleDay <= 2) {
      adjustments.push({ reason: "月经期初期", delta: -0.5 });
      base -= 0.5;
    }
  } else if (cyclePhase === "follicular") {
    adjustments.push({ reason: "卵泡期能量回升", delta: 0.5 });
    base += 0.5;
  } else if (cyclePhase === "ovulation") {
    adjustments.push({ reason: "排卵期窗口", delta: 1 });
    base += 1;
  } else if (cyclePhase === "luteal" && cycleDay >= lateLutealStart) {
    adjustments.push({ reason: "黄体期后期", delta: -0.75 });
    base -= 0.75;
  }

  if (activeSymptoms.length > 0) {
    const d = -0.3 * activeSymptoms.length;
    adjustments.push({ reason: `${activeSymptoms.length}个活跃症状`, delta: d });
    base += d;
  } else {
    adjustments.push({ reason: "无明显症状", delta: 0.5 });
    base += 0.5;
  }

  const final = clamp(base);
  return {
    score: final,
    breakdown: {
      phase: cyclePhase,
      day: cycleDay,
      active_symptoms: activeSymptoms,
      base: 3,
      adjustments,
      final,
      data_source: "healthkit+manual",
    },
  };
}

export function scoreSleepFromHours(
  totalHours: number | null,
  deepHours: number | null,
  efficiency: number | null,
): { score: number | null; breakdown: Record<string, unknown> } {
  if (totalHours == null) return { score: null, breakdown: { final: null, data_source: "none" } };

  const durationScore =
    totalHours >= 7.5 ? 5 : totalHours >= 7 ? 4 : totalHours >= 6 ? 3 : totalHours >= 5 ? 2 : 1;
  const deep = deepHours ?? 0;
  const qualityScore = deep >= 1.5 ? 5 : deep >= 1 ? 4 : deep >= 0.7 ? 3 : deep >= 0.5 ? 2 : 1;
  const eff = efficiency ?? 0.85;
  const effBonus = eff >= 0.9 ? 5 : eff >= 0.8 ? 4 : eff >= 0.7 ? 3 : 2;
  const final = clamp(durationScore * 0.4 + qualityScore * 0.4 + effBonus * 0.2);

  return {
    score: final,
    breakdown: {
      total_hours: totalHours,
      deep_hours: deepHours,
      efficiency: efficiency,
      duration_score: durationScore,
      quality_score: qualityScore,
      final,
      data_source: "healthkit",
    },
  };
}

export function scoreMovement(
  steps: number | null,
  activeCal: number | null,
  ctx: CycleContext,
): { score: number | null; breakdown: Record<string, unknown> } {
  if (steps == null && activeCal == null) {
    return { score: null, breakdown: { final: null, data_source: "none" } };
  }
  const s = steps ?? 0;
  const cycleAdjusted =
    ctx.cyclePhase === "luteal" && ctx.cycleDay >= ctx.typicalCycleLength - 5;
  const isOvulation = ctx.cyclePhase === "ovulation";

  let stepsScore =
    s >= 10000 ? 5 : s >= 7500 ? 4 : s >= 5000 ? 3 : s >= 3000 ? 2 : 1;
  if (cycleAdjusted && s >= 5000) stepsScore = Math.max(stepsScore, 4);
  if (isOvulation && s < 8000) stepsScore = Math.min(stepsScore, 3);

  let workoutBonus = 0;
  if (activeCal != null && activeCal >= 300) workoutBonus = 1;
  else if (activeCal != null && activeCal >= 150) workoutBonus = 0.5;

  const final = clamp(stepsScore * 0.5 + 2 + workoutBonus);
  return {
    score: final,
    breakdown: {
      steps: s,
      active_cal: activeCal,
      workout: null,
      cycle_adjusted: cycleAdjusted,
      final,
      data_source: "healthkit",
    },
  };
}

export function scoreNutrition(
  waterMl: number | null,
  caffeineMg: number | null,
  cravings: boolean | null,
): { score: number | null; breakdown: Record<string, unknown> } {
  if (waterMl == null && caffeineMg == null && cravings == null) {
    return { score: null, breakdown: { final: null, data_source: "none" } };
  }
  const w = waterMl ?? 1000;
  const waterScore = w >= 2000 ? 5 : w >= 1500 ? 4 : w >= 1000 ? 3 : w >= 500 ? 2 : 1;
  let base = waterScore;
  const caffeine = caffeineMg ?? 0;
  if (caffeine <= 200) base += 0.5;
  else if (caffeine > 400) base -= 0.5;
  if (cravings) base -= 1;
  const final = clamp(base);
  return {
    score: final,
    breakdown: {
      water_ml: waterMl,
      caffeine_mg: caffeineMg,
      cravings: cravings ?? false,
      final,
      data_source: "manual+ai_extracted",
    },
  };
}

export function scoreMood(
  moodLabel: string | null,
  energyLevel: number | null,
  hrvVsAvgPct: number | null,
): { score: number | null; breakdown: Record<string, unknown> } {
  let subjective: number | null = null;
  if (moodLabel) {
    const m = moodLabel.toLowerCase();
    if (/开心|高兴|愉快|满足|happy|joy|great|wonderful/i.test(m)) subjective = 4.5;
    else if (/平静|平和|安定|calm|peaceful|relaxed/i.test(m)) subjective = 4.2;
    else if (/还可以|还行|不错|还好|挺好|略好|偏好|fair|okay|ok|decent|fine/i.test(m)) subjective = 3.8;
    else if (/一般|普通|马马虎虎|so-so|meh|neutral/i.test(m)) subjective = 3.2;
    else if (/烦躁|焦虑|低落|累|沮丧|郁闷|irrit|anx|low|sad|down|bad|tired/i.test(m)) subjective = 2.2;
    else if (/很差|糟糕|绝望|terrible|awful|depressed|miserable/i.test(m)) subjective = 1.8;
    else subjective = 3;
  }
  if (energyLevel != null) {
    const e = Math.min(5, Math.max(1, energyLevel));
    subjective = subjective == null ? e : subjective * 0.65 + e * 0.35;
  }

  let hrvInferred: number | null = null;
  if (hrvVsAvgPct != null) {
    if (hrvVsAvgPct >= 15) hrvInferred = 4;
    else if (hrvVsAvgPct <= -15) hrvInferred = 2;
    else hrvInferred = 3;
  }

  if (subjective == null && hrvInferred == null) {
    return { score: null, breakdown: { final: null, data_source: "none" } };
  }
  let final: number;
  if (subjective != null && hrvInferred != null) {
    // Chat / subjective mood should dominate when the user actually said how they feel.
    const subjectiveWeight = moodLabel ? 0.85 : 0.7;
    final = clamp(subjective * subjectiveWeight + hrvInferred * (1 - subjectiveWeight));
  } else {
    final = clamp(subjective ?? hrvInferred!);
  }

  return {
    score: final,
    breakdown: {
      primary_mood: moodLabel,
      energy_level: energyLevel,
      hrv_vs_avg: hrvVsAvgPct,
      subjective_score: subjective,
      hrv_inferred_score: hrvInferred,
      final,
      data_source: moodLabel ? "ai_extracted+healthkit" : subjective != null ? "ai_extracted+healthkit" : "healthkit",
    },
  };
}

export function overallEnergy(scores: Record<DimensionKey, number | null>): number | null {
  const entries = Object.values(scores).filter((v): v is number => v != null);
  if (!entries.length) return null;
  return clamp(avg(entries)!);
}
