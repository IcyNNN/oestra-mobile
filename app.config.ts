import type { ExpoConfig } from "expo/config";
import fs from "fs";
import path from "path";

const baseConfig = require("./app.json") as { expo: ExpoConfig };

function getEnvValue(key: string): string {
  const fromProcess = process.env[key];
  if (fromProcess) {
    return fromProcess;
  }

  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) {
    return "";
  }

  const content = fs.readFileSync(envPath, "utf8");
  const line = content
    .split(/\r?\n/)
    .find((item) => item.trim().startsWith(`${key}=`) && !item.trim().startsWith("#"));
  if (!line) {
    return "";
  }

  return line.slice(line.indexOf("=") + 1).trim();
}

/** When Apple Developer membership isn't active yet: omit HealthKit entitlements + plugins so Personal Team can sign. */
function truthySkipHealthKit(): boolean {
  const v = getEnvValue("SKIP_HEALTHKIT").toLowerCase();
  if (v === "1" || v === "true" || v === "yes") return true;
  const p = process.env.SKIP_HEALTHKIT;
  return p === "1" || p?.toLowerCase() === "true";
}

export default (): ExpoConfig => {
  const skipHealthNative = truthySkipHealthKit();

  const ios =
    skipHealthNative && baseConfig.expo.ios
      ? (() => {
          const { entitlements: _e, infoPlist: pl, ...rest } = baseConfig.expo.ios;
          const infoPlist = pl ? { ...pl } : {};
          delete (infoPlist as Record<string, unknown>).NSHealthShareUsageDescription;
          delete (infoPlist as Record<string, unknown>).NSHealthUpdateUsageDescription;
          return {
            ...rest,
            infoPlist,
          };
        })()
      : baseConfig.expo.ios;

  const basePlugins: NonNullable<ExpoConfig["plugins"]> = [
    ...(baseConfig.expo.plugins ?? []),
    "expo-localization",
    [
      "expo-speech-recognition",
      {
        microphonePermission: "Allow Oestra to use the microphone for voice input.",
        speechRecognitionPermission: "Allow Oestra to transcribe your speech into text.",
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "Allow Oestra to attach photos in chat.",
        cameraPermission: "Allow Oestra to take photos for chat attachments.",
      },
    ],
  ];

  const healthPlugins: NonNullable<ExpoConfig["plugins"]> = [
    [
      "@kayzmann/expo-healthkit",
      {
        healthShareUsageDescription:
          "Oestra reads your health data (menstrual cycles, sleep, heart rate, activity) to provide personalized cycle and hormone insights. Your data stays private and is never sold.",
        healthUpdateUsageDescription:
          "Oestra can save your cycle and symptom records to Apple Health so your data can stay in one place when you choose.",
      },
    ],
    "expo-health-connect",
  ];

  const reactNativeHealthPlugin: NonNullable<ExpoConfig["plugins"]> = [
    [
      "react-native-health",
      {
        healthSharePermission:
          "Oestra reads your health data (menstrual cycles, sleep, heart rate, activity) to provide personalized cycle and hormone insights. Your data stays private and is never sold.",
        healthUpdatePermission:
          "Oestra can save your cycle and symptom records to Apple Health so your data can stay in one place when you choose.",
      },
    ],
  ];

  const tailPlugins: NonNullable<ExpoConfig["plugins"]> = [
    [
      "expo-build-properties",
      {
        android: {
          compileSdkVersion: 35,
          targetSdkVersion: 35,
          minSdkVersion: 26,
        },
      },
    ],
  ];

  const plugins: NonNullable<ExpoConfig["plugins"]> = [
    ...basePlugins,
    ...(skipHealthNative ? [] : healthPlugins),
    ...tailPlugins,
    ...(skipHealthNative ? [] : reactNativeHealthPlugin),
    ...(skipHealthNative ? [] : ["./plugins/stripHealthKitAccess"]),
  ];

  const presetExtra = (baseConfig.expo.extra ?? {}) as Record<string, unknown>;
  // Supabase config precedence at *build* time (EAS / prebuild / Metro):
  //   1. process.env — EAS project secrets / CI env (wins if set)
  //   2. project root .env — local dev only (.env is not uploaded to EAS by default)
  //   3. app.json extra — committed placeholders; override via .env or EAS for real values
  const supabaseUrl =
    getEnvValue("EXPO_PUBLIC_SUPABASE_URL") || String(presetExtra.EXPO_PUBLIC_SUPABASE_URL ?? "");
  const supabaseAnonRaw =
    getEnvValue("EXPO_PUBLIC_SUPABASE_ANON_KEY") || String(presetExtra.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "");
  const supabaseAnon = /YOUR_SUPABASE_ANON_KEY/i.test(supabaseAnonRaw) ? "" : supabaseAnonRaw;

  const supabaseLooksPlaceholder =
    !supabaseUrl ||
    !supabaseAnon ||
    /YOUR_PROJECT_REF/i.test(supabaseUrl) ||
    /YOUR_SUPABASE_ANON_KEY/i.test(supabaseAnon) ||
    /example\.supabase\.co/i.test(supabaseUrl);
  if (supabaseLooksPlaceholder) {
    console.warn(
      "[Oestra] Supabase URL/anon key missing or still placeholder at build time. " +
        "Local: fill .env. EAS/TestFlight: set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY as project secrets, then rebuild.",
    );
  }
  const skipHealthFlag =
    skipHealthNative ? "1" : String(presetExtra.EXPO_PUBLIC_SKIP_HEALTH_NATIVE ?? "0");

  return {
    ...baseConfig.expo,
    ios,
    plugins,
    // runtimeVersion / updates.url 以 app.json 为准（EAS 云端包 + OTA）；勿在此覆盖 policy
    extra: {
      ...presetExtra,
      EXPO_PUBLIC_SUPABASE_URL: supabaseUrl,
      EXPO_PUBLIC_SUPABASE_ANON_KEY: supabaseAnon,
      EXPO_PUBLIC_SKIP_HEALTH_NATIVE: skipHealthFlag,
      // EAS / `eas init` 写入 app.json 的 `extra.eas.projectId`；显式保留，避免部分 CLI 路径解析不到
      ...(typeof presetExtra.eas === "object" && presetExtra.eas !== null
        ? { eas: presetExtra.eas as ExpoConfig["extra"] extends { eas?: infer E } ? E : Record<string, unknown> }
        : {}),
    },
  };
};
