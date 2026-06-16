import * as Localization from "expo-localization";

import type { AppLocale } from "../i18n/types";

function deviceTag(): string {
  return Localization.getLocales()[0]?.languageTag?.toLowerCase() ?? "";
}

/** Mandarin / Cantonese / Traditional Chinese speech tags. */
export function getChineseSpeechTag(): string {
  const tag = deviceTag();
  if (tag.startsWith("zh-hant") || tag.includes("-tw") || tag === "zh-tw") {
    return "zh-TW";
  }
  if (tag.includes("hk") && tag.startsWith("zh")) {
    return "zh-HK";
  }
  return "zh-CN";
}

export function getEnglishSpeechTag(): string {
  const tag = deviceTag();
  if (tag.startsWith("en-gb")) return "en-GB";
  return "en-US";
}

export type SpeechMode = "zh" | "en";

export function speechTagForMode(mode: SpeechMode): string {
  return mode === "en" ? getEnglishSpeechTag() : getChineseSpeechTag();
}

/** Resolve recognition language from UI locale (or explicit speech mode). */
export function getSpeechRecognitionLang(locale: AppLocale, mode?: SpeechMode): string {
  const resolved = mode ?? (locale === "en" ? "en" : "zh");
  return speechTagForMode(resolved);
}
