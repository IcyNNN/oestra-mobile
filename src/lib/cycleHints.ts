/**
 * Lightweight extraction of cycle-related facts from natural Chinese / mixed text.
 * Used by home long-press correction and mirrored server-side in chat Edge Function.
 */

export interface CycleHintResult {
  /** YYYY-MM-DD — inferred menstrual period start (cycle day 1) */
  periodStartIso?: string;
  /** Typical cycle length in days (hormone_profiles) */
  typicalCycleLengthDays?: number;
}

function padDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Local calendar date YYYY-MM-DD for "today" (device/server caller decides timezone). */
export function localTodayIso(): string {
  const d = new Date();
  return padDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/** Shift a YYYY-MM-DD string by `deltaDays` using local date arithmetic. */
export function shiftIsoDate(iso: string, deltaDays: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + deltaDays);
  return padDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

/**
 * From "today is cycle day N", infer period start = today - (N-1) in local time.
 */
export function periodStartFromCycleDayN(cycleDay: number, todayIso = localTodayIso()): string | null {
  if (!Number.isFinite(cycleDay) || cycleDay < 1 || cycleDay > 80) return null;
  return shiftIsoDate(todayIso, -(cycleDay - 1));
}

/**
 * Parse user text for cycle hints (conservative regexes).
 */
/** Parse YYYY-MM-DD or ISO datetime prefix to a local calendar Date (midnight). */
export function parsePeriodStartDate(isoOrDatetime: string): Date | null {
  const datePart = isoOrDatetime.trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(datePart);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Cycle day 1 = period start day; uses local calendar boundaries. */
export function calendarDaysSincePeriodStart(
  periodStartIso: string,
  todayIso: string = localTodayIso(),
): number {
  const start = parsePeriodStartDate(periodStartIso);
  const today = parsePeriodStartDate(todayIso);
  if (!start || !today) return 1;
  const diff = Math.floor((today.getTime() - start.getTime()) / 86400000) + 1;
  return Math.max(1, diff);
}

export type CyclePhase = "menstrual" | "follicular" | "ovulation" | "luteal";

function clampInt(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Map cycle day to phase using typical bleed length and cycle length.
 * Ovulation is estimated ~14 days before the next period (luteal phase model).
 */
export function calculateCyclePhase(
  cycleDay: number,
  typicalCycleLengthDays = 28,
  typicalPeriodLengthDays = 5,
): CyclePhase {
  const cycleLen = clampInt(typicalCycleLengthDays, 21, 45);
  const bleed = clampInt(typicalPeriodLengthDays, 2, 10);
  const day = Math.max(1, Math.min(cycleDay, cycleLen));

  if (day <= bleed) return "menstrual";

  const ovulationDay = Math.min(Math.max(bleed + 3, cycleLen - 14), cycleLen - 10);
  if (day < ovulationDay - 1) return "follicular";
  if (day <= ovulationDay + 1) return "ovulation";
  return "luteal";
}

export interface ResolvedCycleState {
  /** 1-based day within the current inferred cycle (wraps each typical cycle). */
  cycleDay: number;
  /** Period start of the current inferred cycle (rolls forward from last logged start). */
  effectivePeriodStartIso: string;
  /** Full cycles elapsed since the logged period_start. */
  cyclesRolled: number;
  phase: CyclePhase;
}

/**
 * When the user has not logged a new period, advance cycle day by typical length
 * so "周期第 N 天" resets each month instead of growing without bound.
 */
export function resolveCurrentCycleState(params: {
  loggedPeriodStartIso: string;
  typicalCycleLengthDays?: number;
  typicalPeriodLengthDays?: number;
  todayIso?: string;
}): ResolvedCycleState | null {
  const logged = params.loggedPeriodStartIso.trim();
  if (!parsePeriodStartDate(logged)) return null;

  const todayIso = params.todayIso ?? localTodayIso();
  const cycleLen = clampInt(params.typicalCycleLengthDays ?? 28, 21, 45);
  const bleed = clampInt(params.typicalPeriodLengthDays ?? 5, 2, 10);
  const rawDay = calendarDaysSincePeriodStart(logged, todayIso);
  const cyclesRolled = Math.floor((rawDay - 1) / cycleLen);
  const cycleDay = ((rawDay - 1) % cycleLen) + 1;
  const effectivePeriodStartIso =
    shiftIsoDate(logged, cyclesRolled * cycleLen) ?? logged;

  return {
    cycleDay,
    effectivePeriodStartIso,
    cyclesRolled,
    phase: calculateCyclePhase(cycleDay, cycleLen, bleed),
  };
}

export function extractCycleHintsFromText(text: string): CycleHintResult {
  const raw = text.trim();
  if (!raw) return {};

  const out: CycleHintResult = {};

  const typical = raw.match(
    /(?:典型\s*)?周期\s*(?:长度|长约)?\s*(\d{1,2})\s*天|(?:typical\s+)?cycle\s+(?:length\s+)?(?:of\s+)?(\d{1,2})\s*days?/i,
  );
  if (typical) {
    const n = parseInt(typical[1] || typical[2] || "", 10);
    if (n >= 21 && n <= 45) {
      out.typicalCycleLengthDays = n;
    }
  }

  const iso = raw.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) {
    const candidate = iso[1]!;
    const d = new Date(candidate + "T12:00:00");
    if (!Number.isNaN(d.getTime())) {
      out.periodStartIso = candidate;
    }
  }

  const dayPatterns = [
    /(?:经期|周期)\s*第\s*(\d{1,2})\s*天/,
    /今天(?:是)?\s*周期\s*第\s*(\d{1,2})\s*天/,
    /第\s*(\d{1,2})\s*天\s*(?:了)?(?:周期|经期)/,
    /(?:cycle|period)\s+day\s+(\d{1,2})/i,
    /(?:today\s+is\s+)?(?:cycle|period)\s+day\s+(\d{1,2})/i,
    /day\s+(\d{1,2})\s+of\s+(?:my\s+)?(?:cycle|period)/i,
  ];
  for (const re of dayPatterns) {
    const dm = raw.match(re);
    if (dm) {
      const n = parseInt(dm[1]!, 10);
      const start = periodStartFromCycleDayN(n);
      if (start) {
        out.periodStartIso = start;
        break;
      }
    }
  }

  return out;
}
