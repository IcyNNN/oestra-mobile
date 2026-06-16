import AsyncStorage from "@react-native-async-storage/async-storage";
import { TaskHintIOS } from "expo-speech-recognition";
import { Mic } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, Text, TextInput, View, type TextInputProps } from "react-native";
import type { EventSubscription } from "react-native";

import { useTranslation } from "../../i18n";
import {
  getSpeechRecognitionLang,
  type SpeechMode,
  speechTagForMode,
} from "../../utils/speechLocale";

const SPEECH_MODE_KEY = "oestra-speech-mode";

interface VoiceTextInputProps extends TextInputProps {
  showVoiceButton?: boolean;
  /** BCP-47 locale e.g. zh-CN, en-US. Overrides mode toggle when set. */
  speechLang?: string;
  /** Show 中 / EN toggle beside the mic. Default true. */
  bilingualSpeech?: boolean;
  /** Flat row for embedding inside ChatInput (no extra border wrapper). */
  variant?: "default" | "embedded";
}

type ExpoSpeechPkg = {
  ExpoSpeechRecognitionModule: {
    requestPermissionsAsync: () => Promise<{ granted: boolean }>;
    start: (options: {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      iosTaskHint?: string;
      addsPunctuation?: boolean;
    }) => void;
    stop: () => void;
    addListener: (event: string, cb: (payload: unknown) => void) => EventSubscription;
  };
};

function tryLoadExpoSpeech(): ExpoSpeechPkg | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("expo-speech-recognition") as ExpoSpeechPkg;
  } catch {
    return null;
  }
}

export function VoiceTextInput({
  showVoiceButton = true,
  bilingualSpeech = true,
  variant = "default",
  className = "",
  speechLang: speechLangProp,
  value,
  onChangeText,
  ...props
}: VoiceTextInputProps) {
  const { t, locale } = useTranslation();
  const [speechMode, setSpeechMode] = useState<SpeechMode>(locale === "en" ? "en" : "zh");
  const speechLang =
    speechLangProp ?? (bilingualSpeech ? speechTagForMode(speechMode) : getSpeechRecognitionLang(locale));

  const [listening, setListening] = useState(false);
  const baseRef = useRef("");
  const listeningRef = useRef(false);
  const subsRef = useRef<EventSubscription[]>([]);
  const speechPkgRef = useRef<ExpoSpeechPkg | null>(null);

  useEffect(() => {
    void (async () => {
      const stored = await AsyncStorage.getItem(SPEECH_MODE_KEY);
      if (stored === "zh" || stored === "en") {
        setSpeechMode(stored);
      } else {
        setSpeechMode(locale === "en" ? "en" : "zh");
      }
    })();
  }, [locale]);

  const selectSpeechMode = useCallback(async (mode: SpeechMode) => {
    setSpeechMode(mode);
    await AsyncStorage.setItem(SPEECH_MODE_KEY, mode);
  }, []);

  const clearSubscriptions = useCallback(() => {
    subsRef.current.forEach((s) => s.remove());
    subsRef.current = [];
  }, []);

  useEffect(
    () => () => {
      clearSubscriptions();
      if (speechPkgRef.current) {
        try {
          speechPkgRef.current.ExpoSpeechRecognitionModule.stop();
        } catch {
          // ignore
        }
      }
    },
    [clearSubscriptions],
  );

  const handlePressIn = useCallback(async () => {
    const pkg = tryLoadExpoSpeech();
    if (!pkg) {
      Alert.alert(t("voice.previewTitle"), t("voice.previewBody"));
      return;
    }

    speechPkgRef.current = pkg;
    const { ExpoSpeechRecognitionModule: mod } = pkg;
    clearSubscriptions();

    const onResult = (event: { results?: Array<{ transcript?: string }> }) => {
      const transcript = event.results?.[0]?.transcript;
      if (transcript == null || !listeningRef.current) return;
      const prefix = baseRef.current;
      const spacer = prefix.length > 0 && !prefix.endsWith(" ") && !prefix.endsWith("\n") ? " " : "";
      onChangeText?.(`${prefix}${spacer}${transcript}`);
    };

    const onError = (event: { error?: string; message?: string }) => {
      listeningRef.current = false;
      setListening(false);
      if (event.error === "aborted") return;
      Alert.alert(t("voice.errorTitle"), event.message || event.error || t("voice.errorFallback"));
    };

    const onEnd = () => {
      listeningRef.current = false;
      setListening(false);
      clearSubscriptions();
    };

    subsRef.current = [
      mod.addListener("result", onResult as (e: unknown) => void),
      mod.addListener("error", onError as (e: unknown) => void),
      mod.addListener("end", onEnd),
    ];

    try {
      const perm = await mod.requestPermissionsAsync();
      if (!perm.granted) {
        clearSubscriptions();
        Alert.alert(t("voice.permissionTitle"), t("voice.permissionBody"));
        return;
      }
      baseRef.current = typeof value === "string" ? value : "";
      listeningRef.current = true;
      setListening(true);
      mod.start({
        lang: speechLang,
        interimResults: true,
        continuous: true,
        ...(Platform.OS === "ios"
          ? { iosTaskHint: TaskHintIOS.dictation, addsPunctuation: true }
          : {}),
      });
    } catch (e) {
      clearSubscriptions();
      listeningRef.current = false;
      setListening(false);
      const message = e instanceof Error ? e.message : String(e);
      Alert.alert(t("voice.unavailableTitle"), message);
    }
  }, [clearSubscriptions, onChangeText, speechLang, t, value]);

  const handlePressOut = useCallback(() => {
    const pkg = speechPkgRef.current ?? tryLoadExpoSpeech();
    if (!pkg || !listeningRef.current) return;
    try {
      pkg.ExpoSpeechRecognitionModule.stop();
    } catch {
      listeningRef.current = false;
      setListening(false);
      clearSubscriptions();
    }
  }, [clearSubscriptions]);

  const langToggle =
    showVoiceButton && bilingualSpeech && !speechLangProp ? (
      <View className="ml-1 flex-row overflow-hidden rounded-full border border-oestra-mist">
        <Pressable
          onPress={() => void selectSpeechMode("zh")}
          className={`px-2 py-1 ${speechMode === "zh" ? "bg-oestra-purple" : "bg-white"}`}
          accessibilityLabel={t("voice.speechLabelZh")}
        >
          <Text
            className={`font-sans text-[10px] ${speechMode === "zh" ? "text-white" : "text-oestra-text"}`}
          >
            {t("voice.speechZh")}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => void selectSpeechMode("en")}
          className={`px-2 py-1 ${speechMode === "en" ? "bg-oestra-purple" : "bg-white"}`}
          accessibilityLabel={t("voice.speechLabelEn")}
        >
          <Text
            className={`font-sans text-[10px] ${speechMode === "en" ? "text-white" : "text-oestra-text"}`}
          >
            {t("voice.speechEn")}
          </Text>
        </Pressable>
      </View>
    ) : null;

  const micButton = showVoiceButton ? (
    <Pressable
      accessibilityLabel={t("voice.holdToSpeak")}
      accessibilityHint={t("voice.holdToSpeakHint")}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      className={`ml-1 h-9 w-9 items-center justify-center rounded-full ${listening ? "bg-oestra-blush" : "bg-oestra-mist"}`}
    >
      <Mic size={15} color={listening ? "#FFFFFF" : "#3D2B4E"} />
    </Pressable>
  ) : null;

  if (variant === "embedded") {
    return (
      <View className={`min-h-[40px] flex-1 flex-row items-end ${className}`}>
        <TextInput
          {...props}
          value={value}
          onChangeText={onChangeText}
          placeholderTextColor={props.placeholderTextColor ?? "#6B6770"}
          className="max-h-28 min-h-[36px] flex-1 py-2 font-sans text-base text-oestra-text"
        />
        {langToggle}
        {micButton}
      </View>
    );
  }

  return (
    <View>
      <View
        className={`flex-row items-center rounded-2xl border border-oestra-mist bg-white px-4 py-3 ${className}`}
      >
        <TextInput
          {...props}
          value={value}
          onChangeText={onChangeText}
          placeholderTextColor={props.placeholderTextColor ?? "#6B6770"}
          className="flex-1 font-sans text-base text-oestra-text"
        />
        {langToggle}
        {micButton}
        {listening ? (
          <Text className="ml-2 font-sans text-[10px] text-oestra-blush">{t("voice.listening")}</Text>
        ) : null}
      </View>
      {showVoiceButton && bilingualSpeech && !speechLangProp ? (
        <Text className="mt-1 font-sans text-[10px] text-oestra-text-light">
          {speechMode === "en" ? t("voice.speechLabelEn") : t("voice.speechLabelZh")}
        </Text>
      ) : null}
    </View>
  );
}
