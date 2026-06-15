import type { en } from "./locales/en";

export type AppLocale = "zh" | "en";
export type LocalePreference = "system" | AppLocale;
export type TranslationDict = typeof en;

export type TranslationParams = Record<string, string | number>;
