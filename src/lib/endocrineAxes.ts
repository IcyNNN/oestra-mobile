/**
 * Illustrative endocrine axis curves across the cycle, nudged by today's health signals.
 * Not a clinical hormone assay — for wellness visualization only.
 */

export type EndocrineAxisKey = "hpo" | "hpa" | "hpt";

export interface EndocrineAxisPoint {
  day: number;
  hpo: number;
  hpa: number;
  hpt: number;
}

export interface TodayHealthSignals {
  sleepHours: number | null;
  hrvVsAvgPct: number | null;
  restingHeartRate: number | null;
  bodyTempC: number | null;
  steps: number | null;
  overallEnergy: number | null;
  moodScore: number | null;
}

export interface AxisMeta {
  key: EndocrineAxisKey;
  labelZh: string;
  labelEn: string;
  axisZh: string;
  axisEn: string;
  roleZh: string;
  roleEn: string;
  color: string;
}

export const ENDOCRINE_AXES: AxisMeta[] = [
  {
    key: "hpo",
    labelZh: "HPO 轴",
    labelEn: "HPO axis",
    axisZh: "下丘脑 · 垂体 · 卵巢",
    axisEn: "Hypothalamus · Pituitary · Ovary",
    roleZh: "性激素、月经周期、生育",
    roleEn: "Sex hormones, cycle, fertility",
    color: "#E8A4B8",
  },
  {
    key: "hpa",
    labelZh: "HPA 轴",
    labelEn: "HPA axis",
    axisZh: "下丘脑 · 垂体 · 肾上腺",
    axisEn: "Hypothalamus · Pituitary · Adrenal",
    roleZh: "压力反应、皮质醇、能量调度",
    roleEn: "Stress response, cortisol, energy",
    color: "#C8B9D6",
  },
  {
    key: "hpt",
    labelZh: "HPT 轴",
    labelEn: "HPT axis",
    axisZh: "下丘脑 · 垂体 · 甲状腺",
    axisEn: "Hypothalamus · Pituitary · Thyroid",
    roleZh: "代谢速率、能量、体温",
    roleEn: "Metabolism, energy, temperature",
    color: "#A78DBF",
  },
];

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

function cycleOvulationDay(cycleLength: number, periodLength: number): number {
  const len = Math.max(21, Math.min(40, cycleLength));
  const bleed = Math.max(3, Math.min(periodLength, len - 14));
  return Math.min(Math.max(bleed + 3, len - 14), len - 10);
}

/** Baseline axis activity across the cycle (0–1). */
export function buildEndocrineAxisCurves(
  cycleLength: number,
  periodLength: number,
): EndocrineAxisPoint[] {
  const len = Math.max(21, Math.min(40, cycleLength));
  const bleed = Math.max(3, Math.min(periodLength, len - 14));
  const ovDay = cycleOvulationDay(len, bleed);
  const points: EndocrineAxisPoint[] = [];

  for (let day = 1; day <= len; day += 1) {
    let hpo = 0.35;
    let hpa = 0.32;
    let hpt = 0.5;

    if (day <= bleed) {
      hpo = 0.38 + (day / bleed) * 0.12;
      hpa = 0.42;
      hpt = 0.46;
    } else if (day < ovDay - 2) {
      const t = (day - bleed) / Math.max(1, ovDay - bleed - 2);
      hpo = 0.5 + t * 0.42;
      hpa = 0.3 + t * 0.08;
      hpt = 0.48 + t * 0.18;
    } else if (day <= ovDay + 1) {
      hpo = 0.92;
      hpa = 0.28;
      hpt = 0.62;
    } else {
      const t = (day - ovDay) / Math.max(1, len - ovDay);
      hpo = 0.92 - t * 0.35 + t * 0.25;
      hpa = 0.32 + t * 0.38;
      hpt = 0.62 - t * 0.14;
    }

    points.push({ day, hpo: clamp01(hpo), hpa: clamp01(hpa), hpt: clamp01(hpt) });
  }

  return points;
}

export interface TodayAxisEstimate {
  hpo: number;
  hpa: number;
  hpt: number;
  drivers: Partial<Record<EndocrineAxisKey, string[]>>;
}

/** Adjust today's axis levels using synced health + Tide Star scores. */
export function estimateTodayAxes(
  baseline: EndocrineAxisPoint,
  signals: TodayHealthSignals,
  locale: "zh" | "en" = "zh",
): TodayAxisEstimate {
  const drivers: Partial<Record<EndocrineAxisKey, string[]>> = {
    hpo: [],
    hpa: [],
    hpt: [],
  };
  const zh = locale === "zh";

  let hpo = baseline.hpo;
  let hpa = baseline.hpa;
  let hpt = baseline.hpt;

  if (signals.overallEnergy != null) {
    const d = (signals.overallEnergy - 3) * 0.05;
    hpo += d * 0.4;
    hpa -= d * 0.25;
    hpt += d * 0.35;
    if (Math.abs(d) > 0.02) {
      drivers.hpo!.push(zh ? "今日综合能量" : "Today's energy");
      drivers.hpt!.push(zh ? "今日综合能量" : "Today's energy");
    }
  }

  if (signals.moodScore != null) {
    const d = (signals.moodScore - 3) * 0.06;
    hpo += d * 0.2;
    hpa -= d * 0.35;
    drivers.hpa!.push(zh ? "心情评分" : "Mood score");
  }

  if (signals.hrvVsAvgPct != null) {
    if (signals.hrvVsAvgPct <= -12) {
      hpa += 0.12;
      hpo -= 0.04;
      drivers.hpa!.push(zh ? "HRV 低于近期均值" : "HRV below recent avg");
    } else if (signals.hrvVsAvgPct >= 12) {
      hpa -= 0.08;
      hpt += 0.05;
      drivers.hpa!.push(zh ? "HRV 高于近期均值" : "HRV above recent avg");
    }
  }

  if (signals.sleepHours != null) {
    if (signals.sleepHours < 6) {
      hpa += 0.1;
      hpt -= 0.08;
      drivers.hpa!.push(zh ? "睡眠偏短" : "Short sleep");
      drivers.hpt!.push(zh ? "睡眠偏短" : "Short sleep");
    } else if (signals.sleepHours >= 7.5) {
      hpa -= 0.06;
      hpt += 0.05;
      drivers.hpt!.push(zh ? "睡眠充足" : "Adequate sleep");
    }
  }

  if (signals.restingHeartRate != null) {
    if (signals.restingHeartRate >= 78) {
      hpa += 0.07;
      drivers.hpa!.push(zh ? "静息心率偏高" : "Elevated resting HR");
    } else if (signals.restingHeartRate <= 62) {
      hpa -= 0.05;
      drivers.hpa!.push(zh ? "静息心率较低" : "Lower resting HR");
    }
  }

  if (signals.bodyTempC != null) {
    if (signals.bodyTempC >= 37.1) {
      hpt += 0.06;
      drivers.hpt!.push(zh ? "体温略高" : "Slightly elevated temp");
    } else if (signals.bodyTempC <= 36.3) {
      hpt -= 0.05;
      drivers.hpt!.push(zh ? "体温略低" : "Slightly lower temp");
    }
  }

  if (signals.steps != null && signals.steps >= 8000) {
    hpt += 0.04;
    hpa += 0.03;
    drivers.hpt!.push(zh ? "活动量较高" : "Higher activity");
  }

  return {
    hpo: clamp01(hpo),
    hpa: clamp01(hpa),
    hpt: clamp01(hpt),
    drivers,
  };
}

export function axisLevelLabel(value: number, locale: "zh" | "en"): string {
  if (value < 0.35) return locale === "en" ? "Low" : "偏低";
  if (value < 0.65) return locale === "en" ? "Moderate" : "中等";
  return locale === "en" ? "Elevated" : "偏高";
}

export function axisPercent(value: number): number {
  return Math.round(value * 100);
}
