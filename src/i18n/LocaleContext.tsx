import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { resolveSystemLocale } from "./resolveLocale";
import { createTranslator, type TranslationKey } from "./translate";
import type { AppLocale, LocalePreference, TranslationParams } from "./types";

const STORAGE_KEY = "oestra-locale-preference";

interface LocaleContextValue {
  locale: AppLocale;
  preference: LocalePreference;
  setPreference: (next: LocalePreference) => Promise<void>;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  ready: boolean;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<LocalePreference>("system");
  const [ready, setReady] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (stored === "zh" || stored === "en" || stored === "system") {
          setPreferenceState(stored);
        }
      } finally {
        setReady(true);
      }
    })();
  }, []);

  const locale = preference === "system" ? resolveSystemLocale() : preference;

  const setPreference = useCallback(async (next: LocalePreference) => {
    setPreferenceState(next);
    await AsyncStorage.setItem(STORAGE_KEY, next);
  }, []);

  const t = useMemo(() => createTranslator(locale), [locale]);

  const value = useMemo(
    () => ({ locale, preference, setPreference, t, ready }),
    [locale, preference, setPreference, t, ready],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  if (!ctx) {
    throw new Error("useLocale must be used within LocaleProvider");
  }
  return ctx;
}

export function useTranslation() {
  const { t, locale, preference, setPreference, ready } = useLocale();
  return { t, locale, preference, setPreference, ready };
}
