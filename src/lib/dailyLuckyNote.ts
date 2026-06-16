/** Deterministic daily lucky notes (fortune-cookie style) when AI note is unavailable. */

const NOTES_ZH = [
  "今天适合对自己温柔一点，小进步也算数。",
  "放慢半拍，身体会记得你的体贴。",
  "不必事事满分，留出空白也是一种力量。",
  "喝一杯温水，也是给今天的好开头。",
  "把一件小事做完，就足够值得开心。",
  "倾听身体的声音，它比计划更懂你。",
  "今天的好运藏在早睡的十分钟里。",
  "允许自己休息，能量会悄悄回来。",
  "给心情留一扇窗，让风轻轻吹进来。",
  "你已经在照顾自己了，这很了不起。",
  "今天适合散步、晒太阳、说真话。",
  "小小的仪式感，会让日子亮一点。",
  "把注意力放回呼吸，焦虑会松一寸。",
  "对自己说一句「辛苦了」，很有用。",
  "今天适合整理一件小事，心也会轻。",
  "相信周期的节律，你不必一直冲刺。",
  "给未来留余地，今天就能更轻松。",
  "温柔不是软弱，是你今天的超能力。",
  "吃好一顿饭，就是对身体的承诺。",
  "今天的好运：遇见一个让你微笑的瞬间。",
  "把比较放下，你的节奏刚刚好。",
  "允许情绪路过，不必强行赶走它。",
  "今天适合联系一位让你安心的人。",
  "做一件只为自己开心的小事吧。",
  "你值得被好好对待，从你自己开始。",
  "今天的幸运色是让你舒服的那件衣裳。",
  "把期待调低一点，惊喜更容易遇见。",
  "睡个好觉，明天会更清晰。",
  "身体在恢复的路上，请给它时间。",
  "今天的好运签：心宽一寸，路宽一尺。",
  "你比自己想象的更有韧性。",
];

const NOTES_EN = [
  "Be gentle with yourself today—small steps count.",
  "Slow down half a beat; your body will remember your care.",
  "You don't need perfect scores—empty space is strength too.",
  "A glass of water is a good start to the day.",
  "Finishing one small thing is enough to celebrate.",
  "Listen to your body—it knows you better than any plan.",
  "Today's luck may hide in ten extra minutes of sleep.",
  "Rest is allowed; energy returns quietly.",
  "Leave a window open for your mood to breathe.",
  "You're already taking care of yourself—that matters.",
  "A walk, some sun, and honest words suit today well.",
  "A tiny ritual can brighten the whole day.",
  "Return to your breath—anxiety loosens by an inch.",
  "Tell yourself \"good job\"—it helps more than you think.",
  "Tidy one small thing; your mind will feel lighter.",
  "Trust your cycle—you don't have to sprint every day.",
  "Leave room for the future; today gets easier.",
  "Gentleness isn't weakness—it's today's superpower.",
  "One good meal is a promise you keep to your body.",
  "Today's luck: a moment that makes you smile.",
  "Put comparison down—your pace is the right pace.",
  "Let feelings pass through; you don't have to chase them away.",
  "Reach out to someone who helps you feel safe.",
  "Do one thing today just because it makes you happy.",
  "You deserve kindness—starting from yourself.",
  "Today's lucky color is whatever feels comfortable on you.",
  "Lower expectations a little—surprises find you easier.",
  "Sleep well; tomorrow will feel clearer.",
  "Your body is healing—give it time.",
  "Today's fortune: a wider heart opens a wider path.",
  "You're more resilient than you think.",
];

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getDailyLuckyNote(
  dateIso: string,
  userId: string | null | undefined,
  cyclePhase: string,
  locale: "zh" | "en" = "zh",
): string {
  const pool = locale === "en" ? NOTES_EN : NOTES_ZH;
  const seed = `${dateIso}:${userId ?? "guest"}:${cyclePhase}`;
  const idx = hashString(seed) % pool.length;
  return pool[idx] ?? pool[0]!;
}

export function localTodayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
