import * as Localization from "expo-localization";

import type { AppLocale } from "./types";

/** Device locale → app UI language (Chinese unless system is clearly English). */
export function resolveSystemLocale(): AppLocale {
  const tag = Localization.getLocales()[0]?.languageTag?.toLowerCase() ?? "";
  if (tag.startsWith("en")) return "en";
  return "zh";
}
