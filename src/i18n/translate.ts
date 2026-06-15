import { en } from "./locales/en";
import { zh } from "./locales/zh";
import type { AppLocale, TranslationParams } from "./types";

const dictionaries = { zh, en } as const;

type NestedKeyOf<T, Prefix extends string = ""> = T extends object
  ? {
      [K in keyof T & string]: T[K] extends readonly string[]
        ? `${Prefix}${K}`
        : T[K] extends object
          ? NestedKeyOf<T[K], `${Prefix}${K}.`>
          : `${Prefix}${K}`;
    }[keyof T & string]
  : never;

export type TranslationKey = NestedKeyOf<typeof zh>;

function getByPath(obj: Record<string, unknown>, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => {
    if (acc && typeof acc === "object" && part in acc) {
      return (acc as Record<string, unknown>)[part];
    }
    return undefined;
  }, obj);
}

function interpolate(template: string, params?: TranslationParams): string {
  if (!params) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(params[key] ?? ""));
}

export function createTranslator(locale: AppLocale) {
  const dict = dictionaries[locale];
  return function t(key: TranslationKey, params?: TranslationParams): string {
    const value = getByPath(dict as unknown as Record<string, unknown>, key);
    if (typeof value === "string") {
      return interpolate(value, params);
    }
    return key;
  };
}

export function getLocaleDictionary(locale: AppLocale) {
  return dictionaries[locale];
}
