import AsyncStorage from "@react-native-async-storage/async-storage";
import { TaskHintIOS } from "expo-speech-recognition";
import { Mic } from "lucide-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Platform, Pressable, Text, View } from "react-native";
import type { EventSubscription } from "react-native";

import { useTranslation } from "../../i18n";
import { type SpeechMode, speechTagForMode } from "../../utils/speechLocale";

const SPEECH_MODE_KEY = "oestra-speech-mode";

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

interface ChatSpeechAccessoryProps {
  value: string;
  onChangeText: (text: string) => void;
  disabled?: boolean;
}

export function ChatSpeechAccessory({ value, onChangeText, disabled = false }: ChatSpeechAccessoryProps) {
  const { t, locale } = useTranslation();
  const [speechMode, setSpeechMode] = useState<SpeechMode>(locale === "en" ? "en" : "zh");
  const speechLang = speechTagForMode(speechMode);
  const [listening, setListening] = useState(false);
  const baseRef = useRef("");
  const listeningRef = useRef(false);
  const subsRef = useRef<EventSubscription[]>([]);
  const speechPkgRef = useRef<ExpoSpeechPkg | null>(null);

  useEffect(() => {
    void (async () => {
      const stored = await AsyncStorage.getItem(SPEECH_MODE_KEY);
      if (stored === "zh" || stored === "en") setSpeechMode(stored);
      else setSpeechMode(locale === "en" ? "en" : "zh");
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
      try {
        speechPkgRef.current?.ExpoSpeechRecognitionModule.stop();
      } catch {
        /* ignore */
      }
    },
    [clearSubscriptions],
  );

  const handlePressIn = useCallback(async () => {
    if (disabled) return;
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
      onChangeText(`${prefix}${spacer}${transcript}`);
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
      baseRef.current = value;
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
      Alert.alert(t("voice.unavailableTitle"), e instanceof Error ? e.message : String(e));
    }
  }, [clearSubscriptions, disabled, onChangeText, speechLang, t, value]);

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

  return (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <View
        style={{
          flexDirection: "row",
          borderRadius: 999,
          borderWidth: 1,
          borderColor: "#E8E4DD",
          overflow: "hidden",
          marginRight: 4,
        }}
      >
        <Pressable
          onPress={() => void selectSpeechMode("zh")}
          disabled={disabled}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 6,
            backgroundColor: speechMode === "zh" ? "#3D2B4E" : "#FFFFFF",
          }}
          accessibilityLabel={t("voice.speechLabelZh")}
        >
          <Text
            style={{
              fontSize: 11,
              color: speechMode === "zh" ? "#FFFFFF" : "#3D2B4E",
            }}
          >
            {t("voice.speechZh")}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => void selectSpeechMode("en")}
          disabled={disabled}
          style={{
            paddingHorizontal: 8,
            paddingVertical: 6,
            backgroundColor: speechMode === "en" ? "#3D2B4E" : "#FFFFFF",
          }}
          accessibilityLabel={t("voice.speechLabelEn")}
        >
          <Text
            style={{
              fontSize: 11,
              color: speechMode === "en" ? "#FFFFFF" : "#3D2B4E",
            }}
          >
            {t("voice.speechEn")}
          </Text>
        </Pressable>
      </View>
      <Pressable
        accessibilityLabel={t("voice.holdToSpeak")}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: listening ? "#E8A4B8" : "#E8E4DD",
        }}
      >
        <Mic size={16} color={listening ? "#FFFFFF" : "#3D2B4E"} />
      </Pressable>
    </View>
  );
}
