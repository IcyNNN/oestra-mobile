import { createClient } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { Platform } from "react-native";
import "react-native-url-polyfill/auto";

const PLACEHOLDER_URL_RE = /^(?:$|https:\/\/example\.supabase\.co\/?$|.*YOUR_PROJECT_REF.*)/i;
const PLACEHOLDER_KEY_RE = /^(?:$|public-anon-key-placeholder$|YOUR_SUPABASE_ANON_KEY)$/i;

function readRuntimeExtra(): Record<string, string | undefined> {
  const fromExpoConfig = Constants.expoConfig?.extra;
  if (fromExpoConfig && typeof fromExpoConfig === "object") {
    return fromExpoConfig as Record<string, string | undefined>;
  }
  const legacyManifest = (
    Constants as { manifest?: { extra?: Record<string, string | undefined> } }
  ).manifest?.extra;
  return legacyManifest ?? {};
}

/** Prefer the first non-placeholder value across extra + Metro-inlined env. */
function pickSupabaseValue(
  key: "EXPO_PUBLIC_SUPABASE_URL" | "EXPO_PUBLIC_SUPABASE_ANON_KEY",
  isPlaceholder: (value: string) => boolean,
): string {
  const extra = readRuntimeExtra();
  const candidates = [extra[key], process.env[key]].filter(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );

  for (const raw of candidates) {
    const value = raw.trim();
    if (!isPlaceholder(value)) return value;
  }
  return candidates[0]?.trim() ?? "";
}

export const supabaseHttpUrl = pickSupabaseValue(
  "EXPO_PUBLIC_SUPABASE_URL",
  (v) => PLACEHOLDER_URL_RE.test(v),
);
export const supabaseAnonKey = pickSupabaseValue(
  "EXPO_PUBLIC_SUPABASE_ANON_KEY",
  (v) => PLACEHOLDER_KEY_RE.test(v),
);

const fallbackUrl = "https://example.supabase.co";
const fallbackKey = "public-anon-key-placeholder";

/** Project ref from `https://<ref>.supabase.co`. */
export function getSupabaseProjectRef(url = supabaseHttpUrl): string | null {
  const match = url.trim().match(/^https:\/\/([a-z0-9]+)\.supabase\.co\/?$/i);
  return match?.[1] ?? null;
}

function getAnonKeyProjectRef(key = supabaseAnonKey): string | null {
  try {
    const segment = key.split(".")[1];
    if (!segment) return null;
    const payload = JSON.parse(atob(segment)) as { ref?: string };
    return payload.ref ?? null;
  } catch {
    return null;
  }
}

/** True when URL + anon key are present and not build placeholders. */
export function isSupabaseConfigured(): boolean {
  return (
    Boolean(supabaseHttpUrl && supabaseAnonKey) &&
    !PLACEHOLDER_URL_RE.test(supabaseHttpUrl.trim()) &&
    !PLACEHOLDER_KEY_RE.test(supabaseAnonKey.trim())
  );
}

/** User-visible config problem, or null when OK. */
export function getSupabaseConfigIssue(): string | null {
  if (!isSupabaseConfigured()) {
    return "Supabase 未配置：请在 .env（本地）或 EAS production 环境变量中设置 EXPO_PUBLIC_SUPABASE_URL 与 EXPO_PUBLIC_SUPABASE_ANON_KEY，然后重新打 TestFlight 包。";
  }

  const urlRef = getSupabaseProjectRef();
  const keyRef = getAnonKeyProjectRef();
  if (urlRef && keyRef && urlRef !== keyRef) {
    return `Supabase 配置不一致：URL 指向「${urlRef}」，但 anon key 属于「${keyRef}」。请从同一项目的 Dashboard → Settings → API 复制成对值。`;
  }

  return null;
}

export function getSupabaseConfigDebugLine(): string {
  const urlRef = getSupabaseProjectRef() ?? "—";
  const keyRef = getAnonKeyProjectRef() ?? "—";
  const configured = isSupabaseConfigured() ? "已配置" : "未配置";
  return `Supabase ${configured} · URL ref: ${urlRef} · Key ref: ${keyRef}`;
}

/** Map auth/network errors to clearer copy for login/register. */
export function formatAuthErrorMessage(error: unknown, fallback = "操作失败，请稍后重试。"): string {
  const message = error instanceof Error ? error.message : String(error);

  if (/invalid api key/i.test(message)) {
    return "Supabase anon key 无效。请在 EAS production 环境变量中更新 EXPO_PUBLIC_SUPABASE_ANON_KEY（与 Dashboard → API 一致），并重新打 TestFlight 包。";
  }

  if (/failed to fetch|network request failed|network error|fetch failed/i.test(message)) {
    const ref = getSupabaseProjectRef();
    const suffix = ref ? `（App 项目：${ref}）` : "";
    const chinaHint =
      "若你在国内网络，Supabase 域名可能被拦截，请尝试 Wi‑Fi + VPN，或为项目配置 Supabase 自定义域名。";
    return `无法连接 Supabase${suffix}。请检查网络；${chinaHint} 若刚更新密钥，需重新执行 eas build 打新包（OTA 无法更新密钥）。`;
  }

  return message || fallback;
}

const hasValidConfig = isSupabaseConfigured();

if (!hasValidConfig) {
  console.warn(
    "[Oestra] Supabase env vars missing or placeholder.",
    getSupabaseConfigDebugLine(),
  );
}

/** Same key passed to `createClient` — use for Storage REST headers (e.g. native upload). */
export const supabaseApiKey = supabaseAnonKey || fallbackKey;

export const supabase = createClient(supabaseHttpUrl || fallbackUrl, supabaseApiKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
  },
});
